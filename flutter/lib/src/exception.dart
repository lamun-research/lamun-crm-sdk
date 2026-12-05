import 'dart:convert';

/// Error thrown by every failed Lamun CRM call.
///
/// [status] is the HTTP status (0 for network failures and local errors) and
/// [code] the API error code, e.g. `session_expired`, `identity_invalid`,
/// `rate_limited`, `cert_not_allowed`.
class LamunCRMException implements Exception {
  /// Creates an exception. Prefer [LamunCRMException.fromResponse] for HTTP errors.
  const LamunCRMException(this.code, this.message, {this.status = 0});

  /// API error code (`error` in the response body), or a local code such as
  /// `network_error`, `invalid`, `not_initialized`, `unsupported_platform`.
  final String code;

  /// Human readable explanation. For app-validation rejections it says what
  /// to register in Lamun CRM.
  final String message;

  /// HTTP status, 0 when the request never got a response.
  final int status;

  /// Codes the server uses when the app's platform validation rejects a request.
  static const validationCodes = <String>{
    'platform_mismatch',
    'app_not_allowed',
    'cert_not_allowed',
    'team_not_allowed',
    'origin_not_allowed',
  };

  /// Worth retrying (network failure, 429, 5xx).
  bool get retryable => (status == 0 && code == 'network_error') || status == 429 || status >= 500;

  /// The app (package name, signing certificate, bundle ID or Team ID) is not
  /// registered for this publishable key.
  bool get isValidationError => status == 403 && validationCodes.contains(code);

  /// Builds an exception from a non-2xx response with an `{error, message}` body.
  ///
  /// [sentHeaders] are the native identification headers that were sent; they
  /// are quoted in validation errors so the developer can copy the exact values.
  factory LamunCRMException.fromResponse(
    int status,
    String body, {
    Map<String, String> sentHeaders = const {},
  }) {
    var code = 'http_$status';
    var message = '';
    try {
      final j = jsonDecode(body);
      if (j is Map) {
        if (j['error'] is String) code = j['error'] as String;
        if (j['message'] is String) message = j['message'] as String;
      }
    } on FormatException {
      // Non-JSON body (proxy error page): keep the generic code.
    }
    if (message.isEmpty) message = code;
    if (status == 403 && validationCodes.contains(code)) {
      message = _validationHelp(code, message, sentHeaders);
    }
    return LamunCRMException(code, message, status: status);
  }

  static String _validationHelp(String code, String server, Map<String, String> h) {
    final platform = h['X-Lamun-Platform'];
    final appId = h['X-Lamun-App-Id'];
    final cert = h['X-Lamun-App-Cert'];
    final team = h['X-Lamun-Team-Id'];
    final String what;
    switch (code) {
      case 'platform_mismatch':
        what = platform == null
            ? 'The request was sent without native app headers (Flutter web is not supported; '
                'use a web app key with widget.js there) or the publishable key belongs to a non-mobile app.'
            : 'The publishable key does not belong to a Mobile app in Lamun CRM, '
                'or the platform "$platform" is not accepted for it.';
      case 'app_not_allowed':
        what = platform == 'ios'
            ? 'The iOS bundle ID "$appId" is not registered.'
            : 'The Android package name "$appId" is not registered.';
      case 'cert_not_allowed':
        what = 'The signing certificate ${cert ?? '(unknown)'} of package "$appId" is not registered. '
            'Debug, upload and Play App Signing keys each have their own fingerprint; '
            'find them with `./gradlew signingReport` and in Play Console → App integrity.';
      case 'team_not_allowed':
        what = 'The Team ID ${team == null || team.isEmpty ? '(not sent; pass iosTeamId to LamunCRM.init)' : '"$team"'} '
            'does not match the one registered for bundle ID "$appId".';
      default:
        what = 'This app is not allowed to use the publishable key.';
    }
    return '$what Register this app in Lamun CRM → Integrasi → Mobile '
        '(https://crm.lamun.id). Server said: $server';
  }

  @override
  String toString() => 'LamunCRMException($code, status $status): $message';
}
