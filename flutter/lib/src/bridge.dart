import 'dart:convert';

import 'client.dart';

/// Name of the JavaScript channel the hosted chat page posts to.
const String lamunBridgeChannel = 'LamunCRMBridge';

/// Handles the JSON messages the hosted chat page (`chat.html`) posts through
/// the `LamunCRMBridge` JavaScript channel:
///
/// * `{"type":"ready"}`: the chat is loaded.
/// * `{"type":"session_expired"}`: the token died; a new session is created and
///   handed to the page with `window.LamunCRM('setToken', …)`.
/// * `{"type":"unread","count":n}`: updates [LamunCRMClient.unread].
/// * `{"type":"close"}`: the user tapped the close button.
///
/// Independent of the web view so it can be unit tested.
class LamunBridge {
  /// Creates a bridge for [client]. [runJavaScript] evaluates code in the page.
  LamunBridge({
    required this.client,
    required this.runJavaScript,
    required this.onClose,
    this.onReady,
    this.onError,
    this.pageToken,
  });

  /// Client whose session and unread state the page reflects.
  final LamunCRMClient client;

  /// Runs JavaScript in the chat page.
  final Future<void> Function(String script) runJavaScript;

  /// Called on `close`.
  final void Function() onClose;

  /// Called on `ready`.
  final void Function()? onReady;

  /// Called when a message cannot be handled (e.g. the session refresh failed).
  final void Function(Object error)? onError;

  /// The token the page currently uses.
  String? pageToken;

  /// Handles one raw message. Unknown or malformed messages are ignored.
  Future<void> handle(String raw) async {
    Object? msg;
    try {
      msg = jsonDecode(raw);
    } on FormatException {
      return;
    }
    if (msg is! Map) return;
    switch (msg['type']) {
      case 'ready':
        onReady?.call();
      case 'unread':
        final c = msg['count'];
        if (c is num && c >= 0) client.unread.value = c.toInt();
      case 'close':
        onClose();
      case 'session_expired':
        try {
          final t = await client.refreshSession(expired: pageToken);
          pageToken = t;
          await runJavaScript(setTokenScript(t));
        } catch (e) {
          onError?.call(e);
        }
    }
  }

  /// `window.LamunCRM('setToken', "<token>")` with the token safely quoted.
  static String setTokenScript(String token) => "window.LamunCRM('setToken', ${jsonEncode(token)});";
}
