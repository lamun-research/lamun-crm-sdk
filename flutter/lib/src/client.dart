import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/widgets.dart';
import 'package:http/http.dart' as http;

import 'chat_page.dart';
import 'exception.dart';
import 'models.dart';
import 'platform_info.dart';
import 'storage.dart';

/// Default API origin.
const String lamunDefaultBaseUrl = 'https://crm.lamun.id';

/// SDK version, kept in sync with pubspec.yaml.
const String lamunSdkVersion = '0.1.0';

const _sessionCodes = {'session_expired', 'session_required'};

/// A Lamun CRM client for one publishable key.
///
/// Most apps use the static facade `LamunCRM`; create a client directly when
/// you need several keys or want to inject test doubles.
class LamunCRMClient {
  /// Creates a client. [appKey] is the publishable key (`pk_live_…`).
  LamunCRMClient({
    required this.appKey,
    String baseUrl = lamunDefaultBaseUrl,
    this.locale = 'id',
    String? iosTeamId,
    http.Client? httpClient,
    LamunPlatformInfo? platformInfo,
    LamunStorage? storage,
    this.maxRetries = 2,
    this.retryDelay = _defaultRetryDelay,
    this.requestTimeout = const Duration(seconds: 30),
  })  : baseUrl = baseUrl.replaceAll(RegExp(r'/+$'), ''),
        _http = httpClient ?? http.Client(),
        _platformInfo = platformInfo ?? DefaultLamunPlatformInfo(iosTeamId: iosTeamId),
        _storage = storage ?? SharedPreferencesLamunStorage() {
    if (appKey.isEmpty) {
      throw const LamunCRMException('invalid', 'appKey (pk_live_…) is required');
    }
    _ready = _load();
  }

  /// Publishable key.
  final String appKey;

  /// API origin without trailing slash, e.g. `https://crm.lamun.id`.
  final String baseUrl;

  /// Chat UI language: `id` or `en`.
  final String locale;

  /// Automatic retries for session creation and reads on network errors, 429 and 5xx.
  final int maxRetries;

  /// Delay before retry number `attempt` (0-based).
  final Duration Function(int attempt) retryDelay;

  /// Per-request timeout; a timeout is reported as `network_error`.
  final Duration requestTimeout;

  final http.Client _http;
  final LamunPlatformInfo _platformInfo;
  final LamunStorage _storage;

  /// Number of unread team replies. Updated by [unreadCount] and live by the
  /// chat screen while it is open.
  final ValueNotifier<int> unread = ValueNotifier<int>(0);

  final StreamController<int> _unreadCtl = StreamController<int>.broadcast();
  bool _unreadHooked = false;

  late final Future<void> _ready;
  String _anonId = '';
  String? _token;
  String _uid = ''; // external id the stored token belongs to ('' = anonymous)
  String _fp = ''; // fingerprint of the identity the token was created with
  LamunUser? _identity;
  bool _dirty = false;
  LamunSession? _info;
  Future<String>? _inflight;
  Future<Map<String, String>>? _nativeHeaders;

  static Duration _defaultRetryDelay(int attempt) => Duration(milliseconds: 400 * (1 << attempt));

  String _key(String name) => 'lamun_crm:$appKey:$name';

  /// Unread count changes as a stream (same values as [unread]).
  Stream<int> get unreadStream {
    if (!_unreadHooked) {
      _unreadHooked = true;
      unread.addListener(() => _unreadCtl.add(unread.value));
    }
    return _unreadCtl.stream;
  }

  /// The visitor's anonymous ID (stable per install until [logout]).
  Future<String> anonId() async {
    await _ready;
    return _anonId;
  }

  /// The current visitor token, if a session exists.
  String? get token => _token;

  /// The last known session details (null before the first session call).
  LamunSession? get currentSession => _info;

  Future<void> _load() async {
    _anonId = await _storage.read(_key('anon_id')) ?? '';
    if (_anonId.isEmpty) await _rotateAnon();
    _token = await _storage.read(_key('token'));
    if (_token != null && _token!.isEmpty) _token = null;
    _uid = await _storage.read(_key('uid')) ?? '';
    _fp = await _storage.read(_key('fp')) ?? '';
  }

  Future<void> _rotateAnon() async {
    _anonId = randomId(32);
    await _storage.write(_key('anon_id'), _anonId);
  }

  Future<void> _setToken(String? t, [String uid = '', String fp = '']) async {
    _token = t;
    _uid = t == null ? '' : uid;
    _fp = t == null ? '' : fp;
    if (t == null) {
      for (final n in const ['token', 'uid', 'fp']) {
        await _storage.delete(_key(n));
      }
    } else {
      await _storage.write(_key('token'), t);
      await _storage.write(_key('uid'), _uid);
      await _storage.write(_key('fp'), _fp);
    }
  }

  Future<Map<String, String>> _headers() async {
    try {
      return await (_nativeHeaders ??= _detectHeaders());
    } catch (_) {
      _nativeHeaders = null; // try again next time
      rethrow;
    }
  }

  Future<Map<String, String>> _detectHeaders() async {
    try {
      final id = await _platformInfo.identity();
      return id?.toHeaders() ?? const <String, String>{};
    } catch (e) {
      throw LamunCRMException('platform_info_failed', 'Could not read the app identity: $e');
    }
  }

  Future<http.Response> _send(String method, String path, {Object? body, String? bearer}) async {
    final native = await _headers();
    final headers = <String, String>{
      ...native,
      'Accept': 'application/json',
      if (body != null) 'Content-Type': 'application/json',
      if (bearer != null) 'Authorization': 'Bearer $bearer',
    };
    final req = http.Request(method, Uri.parse('$baseUrl$path'))..headers.addAll(headers);
    if (body != null) req.body = jsonEncode(body);
    http.Response res;
    try {
      res = await http.Response.fromStream(await _http.send(req).timeout(requestTimeout))
          .timeout(requestTimeout);
    } on TimeoutException {
      throw const LamunCRMException('network_error', 'Request timed out');
    } catch (e) {
      throw LamunCRMException('network_error', e.toString());
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw LamunCRMException.fromResponse(res.statusCode, res.body, sentHeaders: native);
    }
    return res;
  }

  Future<T> _retrying<T>(Future<T> Function() fn) async {
    for (var attempt = 0;; attempt++) {
      try {
        return await fn();
      } on LamunCRMException catch (e) {
        if (!e.retryable || attempt >= maxRetries) rethrow;
        await Future<void>.delayed(retryDelay(attempt));
      }
    }
  }

  /// Returns a valid token, creating a session when there is none or the identity changed.
  Future<String> _ensureSession() async {
    await _ready;
    for (;;) {
      final inflight = _inflight;
      if (inflight != null) {
        final t = await inflight;
        if (!_dirty && _token == t) return t;
        continue;
      }
      if (_token != null && !_dirty) return _token!;
      final f = _createSession();
      _inflight = f;
      try {
        return await f;
      } finally {
        if (identical(_inflight, f)) _inflight = null;
      }
    }
  }

  Future<String> _createSession() async {
    final user = _identity;
    _dirty = false;
    // A dead token of a verified user without identify() in this run: start over
    // anonymously with a fresh anon_id (the old one was merged into that user).
    if (user == null && _uid.isNotEmpty) {
      await _setToken(null);
      await _rotateAnon();
    }
    final body = <String, Object?>{
      'app_key': appKey,
      'anon_id': _anonId,
      if (user != null) 'user': user.toJson(),
    };
    final Map<String, dynamic> j;
    try {
      final res = await _retrying(() => _send('POST', '/v1/widget/session', body: body));
      j = _json(res);
    } on LamunCRMException catch (e) {
      if (user != null && e.retryable) _dirty = true;
      rethrow;
    }
    final token = j['token'];
    if (token is! String || token.isEmpty) {
      throw const LamunCRMException('invalid_response', 'Session response without token');
    }
    final anon = j['anon_id'];
    if (user == null && anon is String && anon.isNotEmpty && anon != _anonId) {
      _anonId = anon;
      await _storage.write(_key('anon_id'), _anonId);
    }
    await _setToken(token, user?.id ?? '', user == null ? '' : fingerprint(jsonEncode(user.toJson())));
    _info = LamunSession.fromJson(j);
    return token;
  }

  Map<String, dynamic> _json(http.Response res) {
    if (res.body.isEmpty) return const {};
    try {
      final j = jsonDecode(res.body);
      return j is Map<String, dynamic> ? j : const {};
    } on FormatException {
      throw LamunCRMException('invalid_response', 'Response is not JSON', status: res.statusCode);
    }
  }

  Future<Map<String, dynamic>> _request(String method, String path, {Object? body, bool retried = false}) async {
    final t = await _ensureSession();
    try {
      return _json(await _send(method, path, body: body, bearer: t));
    } on LamunCRMException catch (e) {
      if (e.status == 401 && !retried && _sessionCodes.contains(e.code)) {
        if (_token == t) await _setToken(null);
        return _request(method, path, body: body, retried: true);
      }
      rethrow;
    }
  }

  /// Ensures a session and returns its details (contact + public app).
  /// [refresh] re-reads them from the server (e.g. the `online` flag).
  Future<LamunSession> session({bool refresh = false}) async {
    await _ensureSession();
    if (_info == null || refresh) {
      _info = LamunSession.fromJson(await _retrying(() => _request('GET', '/v1/widget/session')));
    }
    return _info!;
  }

  /// Drops the current token and creates a new session for the same visitor.
  /// Used when the chat page reports `session_expired`. Returns the new token.
  ///
  /// Pass the token that expired as [expired]: when the client already holds
  /// a different (newer) token, that one is returned without a new session.
  Future<String> refreshSession({String? expired}) async {
    await _ready;
    if (_inflight == null && _token != null && (expired == null || _token == expired)) {
      await _setToken(null);
    }
    return _ensureSession();
  }

  /// Links the visitor to a user of your app.
  ///
  /// [userHash] = hex(HMAC-SHA256(secret key, [id])) and **must be computed on
  /// your server**; never ship the secret key in the app. Call it after login
  /// and on every app start while the user stays logged in.
  Future<LamunSession> identify({
    required String id,
    required String userHash,
    String? name,
    String? email,
    String? phone,
    Map<String, Object?>? attributes,
  }) async {
    if (id.isEmpty || userHash.isEmpty) {
      throw const LamunCRMException('invalid', 'identify() needs id and userHash');
    }
    await _ready;
    final user = LamunUser(
      id: id,
      userHash: userHash,
      name: name,
      email: email,
      phone: phone,
      attributes: attributes,
    );
    if (_uid.isNotEmpty && _uid != id) {
      // Another user signed in on this device: never reuse their session or anon history.
      await _setToken(null);
      await _rotateAnon();
      _info = null;
      unread.value = 0;
    }
    _identity = user;
    final fp = fingerprint(jsonEncode(user.toJson()));
    if (!(_token != null && _uid == id && _fp == fp)) _dirty = true;
    try {
      return await session();
    } on LamunCRMException catch (e) {
      if (identical(_identity, user) && !e.retryable) {
        _identity = null;
        _dirty = false;
      }
      rethrow;
    }
  }

  /// Forgets the session: drops the token and starts a new anonymous visitor
  /// (new `anon_id`). Call it when the user logs out of your app.
  Future<void> logout() async {
    await _ready;
    _identity = null;
    _dirty = false;
    _info = null;
    await _setToken(null);
    await _rotateAnon();
    unread.value = 0;
  }

  /// Records an event for the visitor (`POST /v1/widget/events`).
  ///
  /// Events have no idempotency key, so they are not retried automatically.
  Future<void> track(String name, [Map<String, Object?>? properties]) async {
    if (!RegExp(r'^[A-Za-z0-9_.:-]{1,64}$').hasMatch(name)) {
      throw LamunCRMException('invalid', 'Event name must match [A-Za-z0-9_.:-]{1,64}: "$name"');
    }
    await _request('POST', '/v1/widget/events', body: {
      'name': name,
      'properties': ?properties,
    });
  }

  /// Fetches the number of unread team replies (sum of `contact_unread` over
  /// the visitor's conversations) and updates [unread].
  Future<int> unreadCount() async {
    final j = await _retrying(() => _request('GET', '/v1/widget/conversations'));
    var n = 0;
    final list = j['conversations'];
    if (list is List) {
      for (final c in list) {
        if (c is Map && c['contact_unread'] is num) n += (c['contact_unread'] as num).toInt();
      }
    }
    unread.value = n;
    return n;
  }

  /// The hosted chat page URL with a fresh session in the fragment.
  Future<Uri> chatUri() async {
    final t = await _ensureSession();
    String enc(String v) => Uri.encodeComponent(v);
    return Uri.parse('$baseUrl/chat.html#app_key=${enc(appKey)}&token=${enc(t)}&locale=${enc(locale)}');
  }

  /// Opens the chat full screen. Completes when the chat is closed.
  Future<void> open(BuildContext context) {
    return Navigator.of(context).push<void>(LamunChatPage.route(this));
  }

  /// Releases the HTTP client and listeners.
  void dispose() {
    _http.close();
    unread.dispose();
    unawaited(_unreadCtl.close());
  }
}

/// URL-safe random ID (`[A-Za-z0-9_-]`) from a secure RNG.
String randomId([int length = 32]) {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  final r = Random.secure();
  return String.fromCharCodes(List.generate(length, (_) => abc.codeUnitAt(r.nextInt(64))));
}

/// Small non-cryptographic fingerprint (FNV-1a, same as the JS SDK) so a raw
/// `user_hash` is never stored.
String fingerprint(String s) {
  var h = 0x811c9dc5;
  for (final c in s.codeUnits) {
    h = ((h ^ c) * 0x01000193) & 0xffffffff;
  }
  return h.toRadixString(36);
}
