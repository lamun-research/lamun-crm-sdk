import 'package:flutter/foundation.dart';
import 'package:package_info_plus/package_info_plus.dart';

/// How this app identifies itself to Lamun CRM (the native client headers of
/// the platform contract).
@immutable
class LamunAppIdentity {
  /// Creates an identity. [platform] is `android`, `ios`, `windows`, `macos` or `linux`.
  const LamunAppIdentity({
    required this.platform,
    required this.appId,
    this.cert,
    this.teamId,
  });

  /// `X-Lamun-Platform`.
  final String platform;

  /// `X-Lamun-App-Id`: Android package name, iOS bundle ID or desktop app ID.
  final String appId;

  /// `X-Lamun-App-Cert`: Android signing-certificate fingerprint (SHA-256 or SHA-1).
  final String? cert;

  /// `X-Lamun-Team-Id`: Apple Team ID (iOS only, optional).
  final String? teamId;

  /// The headers sent on every `/v1/widget/*` request.
  Map<String, String> toHeaders() => {
        'X-Lamun-Platform': platform,
        'X-Lamun-App-Id': appId,
        if (platform == 'android' && cert != null && cert!.isNotEmpty) 'X-Lamun-App-Cert': cert!,
        if (platform == 'ios' && teamId != null && teamId!.isNotEmpty) 'X-Lamun-Team-Id': teamId!,
      };

  @override
  String toString() => 'LamunAppIdentity(${toHeaders()})';
}

/// Supplies the [LamunAppIdentity] of the running app. Inject a custom one in
/// tests or to override detection.
abstract class LamunPlatformInfo {
  /// Returns the identity, or `null` when the platform sends no native headers
  /// (Flutter web).
  Future<LamunAppIdentity?> identity();
}

/// A fixed identity (tests, or apps that want to set the values explicitly).
class StaticLamunPlatformInfo implements LamunPlatformInfo {
  /// Wraps [value].
  const StaticLamunPlatformInfo(this.value);

  /// The identity returned by [identity].
  final LamunAppIdentity? value;

  @override
  Future<LamunAppIdentity?> identity() async => value;
}

/// Detects the identity with `package_info_plus`:
///
/// * Android: package name, and `buildSignature` (SHA-256 of the signing
///   certificate on package_info_plus 8+; SHA-1 from older versions is accepted too).
/// * iOS: bundle ID, plus [iosTeamId] when given (iOS does not expose the
///   Team ID to the app at runtime).
/// * Desktop: [desktopAppId] or the package name/bundle ID.
class DefaultLamunPlatformInfo implements LamunPlatformInfo {
  /// Creates the default detector.
  DefaultLamunPlatformInfo({this.iosTeamId, this.desktopAppId});

  /// Apple Team ID sent as `X-Lamun-Team-Id` on iOS.
  final String? iosTeamId;

  /// App ID sent on Windows/macOS/Linux instead of the detected one.
  final String? desktopAppId;

  Future<LamunAppIdentity?>? _cached;

  @override
  Future<LamunAppIdentity?> identity() => _cached ??= _detect();

  Future<LamunAppIdentity?> _detect() async {
    if (kIsWeb) return null;
    final platform = switch (defaultTargetPlatform) {
      TargetPlatform.android => 'android',
      TargetPlatform.iOS => 'ios',
      TargetPlatform.windows => 'windows',
      TargetPlatform.macOS => 'macos',
      TargetPlatform.linux => 'linux',
      TargetPlatform.fuchsia => null,
    };
    if (platform == null) return null;
    final info = await PackageInfo.fromPlatform();
    switch (platform) {
      case 'android':
        return LamunAppIdentity(
          platform: platform,
          appId: info.packageName,
          cert: normalizeCertFingerprint(info.buildSignature),
        );
      case 'ios':
        return LamunAppIdentity(platform: platform, appId: info.packageName, teamId: iosTeamId);
      default:
        return LamunAppIdentity(platform: platform, appId: desktopAppId ?? info.packageName);
    }
  }
}

/// Normalises a certificate fingerprint to uppercase hex with `:` separators
/// (`AB:CD:…`). Returns `null` unless it is a SHA-256 (32 bytes) or SHA-1
/// (20 bytes) digest.
String? normalizeCertFingerprint(String? raw) {
  if (raw == null) return null;
  final hex = raw.replaceAll(RegExp(r'[\s:]'), '').toUpperCase();
  if (!RegExp(r'^[0-9A-F]+$').hasMatch(hex) || (hex.length != 64 && hex.length != 40)) {
    return null;
  }
  final pairs = <String>[];
  for (var i = 0; i < hex.length; i += 2) {
    pairs.add(hex.substring(i, i + 2));
  }
  return pairs.join(':');
}
