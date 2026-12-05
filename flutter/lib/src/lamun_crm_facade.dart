import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';

import 'client.dart';
import 'exception.dart';
import 'models.dart';

/// Static entry point: `LamunCRM.init(appKey: …)` once, then use the other
/// methods anywhere. All of them delegate to [instance].
abstract final class LamunCRM {
  static LamunCRMClient? _instance;

  /// Configures the SDK. Call once, e.g. in `main()` before `runApp`.
  ///
  /// * [appKey]: publishable key of a **Mobile** app in Lamun CRM (`pk_live_…`).
  /// * [baseUrl]: API origin, default `https://crm.lamun.id`.
  /// * [locale]: chat language, `id` (default) or `en`.
  /// * [iosTeamId]: Apple Team ID, sent as `X-Lamun-Team-Id` on iOS. Needed
  ///   only when the iOS entry in Lamun CRM has a Team ID.
  static LamunCRMClient init({
    required String appKey,
    String baseUrl = lamunDefaultBaseUrl,
    String locale = 'id',
    String? iosTeamId,
  }) {
    final current = _instance;
    if (current != null &&
        current.appKey == appKey &&
        current.baseUrl == baseUrl.replaceAll(RegExp(r'/+$'), '') &&
        current.locale == locale) {
      return current;
    }
    return _instance = LamunCRMClient(
      appKey: appKey,
      baseUrl: baseUrl,
      locale: locale,
      iosTeamId: iosTeamId,
    );
  }

  /// Replaces the shared client (tests, or a client built with custom options).
  static void useClient(LamunCRMClient? client) => _instance = client;

  /// The client configured by [init].
  static LamunCRMClient get instance {
    final c = _instance;
    if (c == null) {
      throw const LamunCRMException('not_initialized', 'Call LamunCRM.init(appKey: …) first');
    }
    return c;
  }

  /// Whether [init] has been called.
  static bool get isInitialized => _instance != null;

  /// See [LamunCRMClient.identify].
  static Future<LamunSession> identify({
    required String id,
    required String userHash,
    String? name,
    String? email,
    String? phone,
    Map<String, Object?>? attributes,
  }) =>
      instance.identify(
        id: id,
        userHash: userHash,
        name: name,
        email: email,
        phone: phone,
        attributes: attributes,
      );

  /// See [LamunCRMClient.logout].
  static Future<void> logout() => instance.logout();

  /// See [LamunCRMClient.track].
  static Future<void> track(String name, [Map<String, Object?>? properties]) =>
      instance.track(name, properties);

  /// See [LamunCRMClient.open].
  static Future<void> open(BuildContext context) => instance.open(context);

  /// See [LamunCRMClient.unreadCount].
  static Future<int> unreadCount() => instance.unreadCount();

  /// See [LamunCRMClient.unread].
  static ValueListenable<int> get unread => instance.unread;

  /// See [LamunCRMClient.unreadStream].
  static Stream<int> get unreadStream => instance.unreadStream;

  /// See [LamunCRMClient.session].
  static Future<LamunSession> session({bool refresh = false}) => instance.session(refresh: refresh);
}
