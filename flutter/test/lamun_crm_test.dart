import 'dart:convert';

import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:lamun_crm/lamun_crm.dart';

const appKey = 'pk_live_0123456789abcdef0123456789abcdef';
const sha256 =
    'ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12cd34ef56ab12';
const sha256Colons =
    'AB:12:CD:34:EF:56:AB:12:CD:34:EF:56:AB:12:CD:34:EF:56:AB:12:CD:34:EF:56:AB:12:CD:34:EF:56:AB:12';

const android = LamunAppIdentity(platform: 'android', appId: 'com.toko.app', cert: sha256Colons);
const ios = LamunAppIdentity(platform: 'ios', appId: 'com.toko.ios', teamId: 'ABCDE12345');

/// A fake backend recording every request.
class FakeServer {
  final requests = <http.Request>[];
  final handlers = <String, List<http.Response Function(http.Request)>>{};
  var sessions = 0;

  /// Queues a one-shot response for `METHOD /path` (falls back to defaults).
  void queue(String route, http.Response Function(http.Request) h) =>
      (handlers[route] ??= []).add(h);

  List<http.Request> calls(String route) =>
      requests.where((r) => '${r.method} ${r.url.path}' == route).toList();

  Map<String, dynamic> body(http.Request r) => jsonDecode(r.body) as Map<String, dynamic>;

  late final client = MockClient((req) async {
    requests.add(req);
    final route = '${req.method} ${req.url.path}';
    final q = handlers[route];
    if (q != null && q.isNotEmpty) return q.removeAt(0)(req);
    switch (route) {
      case 'POST /v1/widget/session':
        sessions++;
        final b = body(req);
        final user = b['user'] as Map?;
        return json(201, {
          'token': 'vt_$sessions',
          'expires_in': 2592000,
          if (user == null) 'anon_id': b['anon_id'],
          'contact': {'id': 'ct_1', 'name': user?['name'] ?? '', 'email': '', 'verified': user != null},
          'app': {'name': 'Toko', 'platform': 'mobile', 'settings': {}, 'identity_required': false, 'online': true},
        });
      case 'GET /v1/widget/session':
        return json(200, {
          'contact': {'id': 'ct_1', 'name': 'Sari', 'email': '', 'verified': false},
          'app': {'name': 'Toko', 'online': false},
        });
      case 'POST /v1/widget/events':
        return http.Response('', 202);
      case 'GET /v1/widget/conversations':
        return json(200, {
          'conversations': [
            {'id': 'c1', 'contact_unread': 2},
            {'id': 'c2', 'contact_unread': 0},
            {'id': 'c3', 'contact_unread': 3},
          ],
        });
    }
    return json(404, {'error': 'not_found', 'message': 'not found'});
  });
}

http.Response json(int status, Object body) =>
    http.Response(jsonEncode(body), status, headers: {'content-type': 'application/json'});

LamunCRMClient makeClient(
  FakeServer s, {
  LamunAppIdentity? identity = android,
  MemoryLamunStorage? storage,
  String locale = 'id',
}) =>
    LamunCRMClient(
      appKey: appKey,
      baseUrl: 'https://crm.example.test/',
      locale: locale,
      httpClient: s.client,
      platformInfo: StaticLamunPlatformInfo(identity),
      storage: storage ?? MemoryLamunStorage(),
      retryDelay: (_) => Duration.zero,
    );

void main() {
  group('native headers', () {
    test('android sends platform, package and cert on every widget call', () async {
      final s = FakeServer();
      final c = makeClient(s);
      await c.track('lihat_produk');
      expect(s.requests, hasLength(2));
      for (final r in s.requests) {
        expect(r.headers['X-Lamun-Platform'], 'android');
        expect(r.headers['X-Lamun-App-Id'], 'com.toko.app');
        expect(r.headers['X-Lamun-App-Cert'], sha256Colons);
        expect(r.headers.containsKey('X-Lamun-Team-Id'), isFalse);
        expect(r.headers.containsKey('Origin'), isFalse);
      }
      expect(s.requests[1].headers['Authorization'], 'Bearer vt_1');
    });

    test('ios sends bundle id and team id, never a cert', () async {
      final s = FakeServer();
      await makeClient(s, identity: ios).session();
      final h = s.requests.single.headers;
      expect(h['X-Lamun-Platform'], 'ios');
      expect(h['X-Lamun-App-Id'], 'com.toko.ios');
      expect(h['X-Lamun-Team-Id'], 'ABCDE12345');
      expect(h.containsKey('X-Lamun-App-Cert'), isFalse);
    });

    test('ios without team id omits the header', () async {
      final s = FakeServer();
      await makeClient(s, identity: const LamunAppIdentity(platform: 'ios', appId: 'com.toko.ios')).session();
      expect(s.requests.single.headers.containsKey('X-Lamun-Team-Id'), isFalse);
    });

    test('no identity (web) sends no native headers', () async {
      final s = FakeServer();
      await makeClient(s, identity: null).session();
      expect(s.requests.single.headers.keys.where((k) => k.startsWith('X-Lamun')), isEmpty);
    });

    test('platform info failure becomes a LamunCRMException', () async {
      final s = FakeServer();
      final c = LamunCRMClient(
        appKey: appKey,
        httpClient: s.client,
        platformInfo: _ThrowingInfo(),
        storage: MemoryLamunStorage(),
      );
      await expectLater(c.session(), throwsA(isA<LamunCRMException>().having((e) => e.code, 'code', 'platform_info_failed')));
    });

    test('normalizeCertFingerprint', () {
      expect(normalizeCertFingerprint(sha256), sha256Colons);
      expect(normalizeCertFingerprint(sha256Colons.toLowerCase()), sha256Colons);
      expect(normalizeCertFingerprint('a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2'), hasLength(59));
      expect(normalizeCertFingerprint(''), isNull);
      expect(normalizeCertFingerprint('xyz'), isNull);
      expect(normalizeCertFingerprint(null), isNull);
    });
  });

  group('session', () {
    test('creates once with app_key and a persisted anon_id, then reuses the token', () async {
      final s = FakeServer();
      final storage = MemoryLamunStorage();
      final c = makeClient(s, storage: storage);
      final info = await c.session();
      await c.track('a');
      await c.track('b');
      expect(s.calls('POST /v1/widget/session'), hasLength(1));
      final b = s.body(s.requests.first);
      expect(b['app_key'], appKey);
      expect(b['anon_id'], matches(RegExp(r'^[A-Za-z0-9_-]{32}$')));
      expect(b.containsKey('user'), isFalse);
      expect(info.contact.id, 'ct_1');
      expect(info.online, isTrue);
      expect(storage.values['lamun_crm:$appKey:token'], 'vt_1');
      expect(storage.values['lamun_crm:$appKey:anon_id'], b['anon_id']);
    });

    test('concurrent calls share one session request', () async {
      final s = FakeServer();
      final c = makeClient(s);
      await Future.wait([c.track('a'), c.track('b'), c.unreadCount()]);
      expect(s.calls('POST /v1/widget/session'), hasLength(1));
    });

    test('a stored token and anon_id are reused across restarts', () async {
      final s = FakeServer();
      final storage = MemoryLamunStorage();
      await makeClient(s, storage: storage).session();
      final anon = storage.values['lamun_crm:$appKey:anon_id'];

      final s2 = FakeServer();
      final c2 = makeClient(s2, storage: storage);
      await c2.track('x');
      expect(s2.calls('POST /v1/widget/session'), isEmpty);
      expect(s2.requests.single.headers['Authorization'], 'Bearer vt_1');
      expect(await c2.anonId(), anon);
    });

    test('401 session_expired creates a new session with the same anon_id and retries', () async {
      final s = FakeServer();
      final c = makeClient(s);
      await c.session();
      s.queue('POST /v1/widget/events', (_) => json(401, {'error': 'session_expired', 'message': 'expired'}));
      await c.track('x');
      final sessions = s.calls('POST /v1/widget/session');
      expect(sessions, hasLength(2));
      expect(s.body(sessions[1])['anon_id'], s.body(sessions[0])['anon_id']);
      final events = s.calls('POST /v1/widget/events');
      expect(events.map((r) => r.headers['Authorization']), ['Bearer vt_1', 'Bearer vt_2']);
      expect(c.token, 'vt_2');
    });

    test('session(refresh: true) re-reads GET /v1/widget/session', () async {
      final s = FakeServer();
      final c = makeClient(s);
      await c.session();
      final info = await c.session(refresh: true);
      expect(info.online, isFalse);
      expect(info.contact.name, 'Sari');
    });

    test('refreshSession only replaces the token that expired', () async {
      final s = FakeServer();
      final c = makeClient(s);
      await c.session();
      expect(await c.refreshSession(expired: 'vt_old'), 'vt_1');
      expect(await c.refreshSession(expired: 'vt_1'), 'vt_2');
      expect(s.calls('POST /v1/widget/session'), hasLength(2));
    });

    test('chatUri carries app_key, token and locale in the fragment', () async {
      final s = FakeServer();
      final uri = await makeClient(s, locale: 'en').chatUri();
      expect(uri.toString(), 'https://crm.example.test/chat.html#app_key=$appKey&token=vt_1&locale=en');
    });
  });

  group('identify / logout', () {
    test('identify sends the user and merges the anonymous anon_id', () async {
      final s = FakeServer();
      final c = makeClient(s);
      await c.session();
      final info = await c.identify(
        id: 'user-42',
        userHash: 'hash42',
        name: 'Sari',
        email: 'sari@x.com',
        attributes: {'plan': 'pro'},
      );
      expect(info.contact.verified, isTrue);
      final sessions = s.calls('POST /v1/widget/session');
      expect(sessions, hasLength(2));
      final b = s.body(sessions[1]);
      expect(b['anon_id'], s.body(sessions[0])['anon_id']);
      expect(b['user'], {
        'id': 'user-42',
        'user_hash': 'hash42',
        'name': 'Sari',
        'email': 'sari@x.com',
        'attributes': {'plan': 'pro'},
      });
    });

    test('identify with the same user after a restart reuses the stored token', () async {
      final s = FakeServer();
      final storage = MemoryLamunStorage();
      await makeClient(s, storage: storage).identify(id: 'u1', userHash: 'h1');
      final s2 = FakeServer();
      await makeClient(s2, storage: storage).identify(id: 'u1', userHash: 'h1');
      expect(s2.calls('POST /v1/widget/session'), isEmpty);
      expect(s2.calls('GET /v1/widget/session'), hasLength(1));
      expect(storage.values.values.join(), isNot(contains('h1')), reason: 'raw user_hash is never stored');
    });

    test('identify as another user rotates anon_id', () async {
      final s = FakeServer();
      final c = makeClient(s);
      await c.identify(id: 'u1', userHash: 'h1');
      final before = await c.anonId();
      await c.identify(id: 'u2', userHash: 'h2');
      expect(await c.anonId(), isNot(before));
      final sessions = s.calls('POST /v1/widget/session');
      expect(s.body(sessions.last)['anon_id'], await c.anonId());
    });

    test('identify needs id and userHash', () async {
      final c = makeClient(FakeServer());
      await expectLater(c.identify(id: '', userHash: 'x'), throwsA(isA<LamunCRMException>()));
    });

    test('identity_invalid is surfaced and the identity is dropped', () async {
      final s = FakeServer();
      final c = makeClient(s);
      s.queue('POST /v1/widget/session', (_) => json(401, {'error': 'identity_invalid', 'message': 'bad hash'}));
      await expectLater(
        c.identify(id: 'u1', userHash: 'bad'),
        throwsA(isA<LamunCRMException>().having((e) => e.code, 'code', 'identity_invalid').having((e) => e.status, 'status', 401)),
      );
      await c.session();
      expect(s.body(s.calls('POST /v1/widget/session').last).containsKey('user'), isFalse);
    });

    test('logout drops the token and rotates anon_id', () async {
      final s = FakeServer();
      final storage = MemoryLamunStorage();
      final c = makeClient(s, storage: storage);
      await c.identify(id: 'u1', userHash: 'h1');
      c.unread.value = 4;
      final before = await c.anonId();
      await c.logout();
      expect(c.token, isNull);
      expect(c.unread.value, 0);
      expect(storage.values.containsKey('lamun_crm:$appKey:token'), isFalse);
      expect(await c.anonId(), isNot(before));
      await c.track('after_logout');
      final last = s.calls('POST /v1/widget/session').last;
      expect(s.body(last).containsKey('user'), isFalse);
      expect(s.body(last)['anon_id'], await c.anonId());
    });
  });

  group('track / unread', () {
    test('track posts name and properties', () async {
      final s = FakeServer();
      await makeClient(s).track('checkout', {'total': 150000, 'sku': 'KAOS-01'});
      final r = s.calls('POST /v1/widget/events').single;
      expect(s.body(r), {
        'name': 'checkout',
        'properties': {'total': 150000, 'sku': 'KAOS-01'},
      });
      expect(r.headers['content-type'], startsWith('application/json'));
    });

    test('track without properties sends only the name', () async {
      final s = FakeServer();
      await makeClient(s).track('open_app');
      expect(s.body(s.calls('POST /v1/widget/events').single), {'name': 'open_app'});
    });

    test('track rejects invalid names locally', () async {
      final s = FakeServer();
      await expectLater(makeClient(s).track('bad name!'), throwsA(isA<LamunCRMException>()));
      expect(s.requests, isEmpty);
    });

    test('unreadCount sums contact_unread and updates the notifier and stream', () async {
      final s = FakeServer();
      final c = makeClient(s);
      final seen = <int>[];
      c.unreadStream.listen(seen.add);
      expect(await c.unreadCount(), 5);
      expect(c.unread.value, 5);
      await Future<void>.delayed(Duration.zero);
      expect(seen, [5]);
    });
  });

  group('bridge', () {
    late FakeServer s;
    late LamunCRMClient c;
    late List<String> scripts;
    late int closed;
    late int ready;
    late LamunBridge bridge;

    setUp(() async {
      s = FakeServer();
      c = makeClient(s);
      await c.session();
      scripts = [];
      closed = 0;
      ready = 0;
      bridge = LamunBridge(
        client: c,
        runJavaScript: (js) async => scripts.add(js),
        onClose: () => closed++,
        onReady: () => ready++,
        pageToken: c.token,
      );
    });

    test('ready, unread and close', () async {
      await bridge.handle('{"type":"ready"}');
      await bridge.handle('{"type":"unread","count":7}');
      await bridge.handle('{"type":"close"}');
      expect(ready, 1);
      expect(c.unread.value, 7);
      expect(closed, 1);
    });

    test('session_expired refreshes the session and hands the token to the page', () async {
      await bridge.handle('{"type":"session_expired"}');
      expect(s.calls('POST /v1/widget/session'), hasLength(2));
      expect(scripts, ["window.LamunCRM('setToken', \"vt_2\");"]);
      expect(bridge.pageToken, 'vt_2');
    });

    test('session refresh failure is reported, not thrown', () async {
      final errors = <Object>[];
      final b = LamunBridge(client: c, runJavaScript: (_) async {}, onClose: () {}, onError: errors.add, pageToken: c.token);
      s.queue('POST /v1/widget/session', (_) => json(403, {'error': 'cert_not_allowed', 'message': 'no'}));
      await b.handle('{"type":"session_expired"}');
      expect(errors.single, isA<LamunCRMException>());
    });

    test('malformed and unknown messages are ignored', () async {
      await bridge.handle('not json');
      await bridge.handle('[1,2]');
      await bridge.handle('{"type":"unread","count":"x"}');
      await bridge.handle('{"type":"something_new"}');
      expect(c.unread.value, 0);
      expect(closed + ready, 0);
      expect(scripts, isEmpty);
    });

    test('setTokenScript quotes the token safely', () {
      expect(LamunBridge.setTokenScript("a'b\"c"), "window.LamunCRM('setToken', \"a'b\\\"c\");");
    });
  });

  group('errors', () {
    test('403 cert_not_allowed explains what to register', () async {
      final s = FakeServer();
      s.queue('POST /v1/widget/session', (_) => json(403, {'error': 'cert_not_allowed', 'message': 'certificate not allowed'}));
      try {
        await makeClient(s).session();
        fail('expected an exception');
      } on LamunCRMException catch (e) {
        expect(e.status, 403);
        expect(e.code, 'cert_not_allowed');
        expect(e.isValidationError, isTrue);
        expect(e.retryable, isFalse);
        expect(e.message, contains('Integrasi → Mobile'));
        expect(e.message, contains(sha256Colons));
        expect(e.message, contains('com.toko.app'));
        expect(e.message, contains('certificate not allowed'));
      }
      expect(s.requests, hasLength(1), reason: 'validation errors are not retried');
    });

    for (final code in ['platform_mismatch', 'app_not_allowed', 'team_not_allowed']) {
      test('403 $code is a validation error with registration help', () {
        final e = LamunCRMException.fromResponse(
          403,
          jsonEncode({'error': code, 'message': 'm'}),
          sentHeaders: ios.toHeaders(),
        );
        expect(e.isValidationError, isTrue);
        expect(e.message, contains('Lamun CRM → Integrasi → Mobile'));
      });
    }

    test('app_not_allowed names the iOS bundle id', () {
      final e = LamunCRMException.fromResponse(403, '{"error":"app_not_allowed","message":"m"}', sentHeaders: ios.toHeaders());
      expect(e.message, contains('com.toko.ios'));
    });

    test('non-JSON error bodies map to http_<status>', () {
      final e = LamunCRMException.fromResponse(502, '<html>bad gateway</html>');
      expect(e.code, 'http_502');
      expect(e.retryable, isTrue);
    });

    test('5xx and network errors are retried, then succeed', () async {
      final s = FakeServer();
      s.queue('POST /v1/widget/session', (_) => json(503, {'error': 'unavailable', 'message': 'x'}));
      s.queue('POST /v1/widget/session', (_) => throw http.ClientException('offline'));
      final info = await makeClient(s).session();
      expect(info.contact.id, 'ct_1');
      final sessions = s.calls('POST /v1/widget/session');
      expect(sessions, hasLength(3));
      expect(sessions.map((r) => s.body(r)['anon_id']).toSet(), hasLength(1), reason: 'same anon_id on retries');
    });

    test('gives up after maxRetries with network_error', () async {
      final s = FakeServer();
      for (var i = 0; i < 3; i++) {
        s.queue('POST /v1/widget/session', (_) => throw http.ClientException('offline'));
      }
      await expectLater(
        makeClient(s).session(),
        throwsA(isA<LamunCRMException>().having((e) => e.code, 'code', 'network_error').having((e) => e.status, 'status', 0)),
      );
      expect(s.requests, hasLength(3));
    });

    test('rate limits on events are surfaced (events are not retried)', () async {
      final s = FakeServer();
      final c = makeClient(s);
      s.queue('POST /v1/widget/events', (_) => json(429, {'error': 'rate_limited', 'message': 'slow down'}));
      await expectLater(c.track('x'), throwsA(isA<LamunCRMException>().having((e) => e.code, 'code', 'rate_limited')));
      expect(s.calls('POST /v1/widget/events'), hasLength(1));
    });
  });

  group('navigation policy', () {
    final base = Uri.parse('https://crm.lamun.id');

    test('CRM origin loads in the web view', () {
      expect(decideNavigation(base, 'https://crm.lamun.id/chat.html#x=1'), LamunNavigation.allow);
      expect(decideNavigation(base, 'about:blank'), LamunNavigation.allow);
    });

    test('other links open externally from the main frame only', () {
      expect(decideNavigation(base, 'https://toko.com/promo'), LamunNavigation.external);
      expect(decideNavigation(base, 'mailto:cs@toko.com'), LamunNavigation.external);
      expect(decideNavigation(base, 'tel:+6281234'), LamunNavigation.external);
      expect(decideNavigation(base, 'https://ads.example/frame', isMainFrame: false), LamunNavigation.block);
    });

    test('lookalike origins and dangerous schemes are blocked or external', () {
      expect(decideNavigation(base, 'http://crm.lamun.id/chat.html'), LamunNavigation.external);
      expect(decideNavigation(base, 'https://crm.lamun.id:8443/'), LamunNavigation.external);
      expect(decideNavigation(base, 'https://crm.lamun.id.evil.com/'), LamunNavigation.external);
      expect(decideNavigation(base, 'javascript:alert(1)'), LamunNavigation.block);
      expect(decideNavigation(base, 'file:///etc/passwd'), LamunNavigation.block);
      expect(decideNavigation(base, 'intent://scan#Intent;end'), LamunNavigation.block);
    });
  });

  group('LamunCRM facade', () {
    tearDown(() => LamunCRM.useClient(null));

    test('throws not_initialized before init', () {
      LamunCRM.useClient(null);
      expect(() => LamunCRM.instance, throwsA(isA<LamunCRMException>().having((e) => e.code, 'code', 'not_initialized')));
    });

    test('delegates to the configured client', () async {
      final s = FakeServer();
      LamunCRM.useClient(makeClient(s));
      await LamunCRM.track('x');
      expect(await LamunCRM.unreadCount(), 5);
      expect(LamunCRM.unread.value, 5);
    });

    test('init requires an app key', () {
      expect(() => LamunCRMClient(appKey: '', storage: MemoryLamunStorage()), throwsA(isA<LamunCRMException>()));
    });
  });
}

class _ThrowingInfo implements LamunPlatformInfo {
  @override
  Future<LamunAppIdentity?> identity() async => throw StateError('no plugin');
}
