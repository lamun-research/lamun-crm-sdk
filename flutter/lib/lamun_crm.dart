/// Flutter SDK for Lamun CRM (https://crm.lamun.id).
///
/// ```dart
/// LamunCRM.init(appKey: 'pk_live_…');
/// await LamunCRM.identify(id: user.id, userHash: hashFromYourServer);
/// LamunCRM.open(context);
/// ```
library;

export 'src/bridge.dart' show LamunBridge, lamunBridgeChannel;
export 'src/chat_page.dart' show LamunChatPage;
export 'src/client.dart' show LamunCRMClient, lamunDefaultBaseUrl, lamunSdkVersion;
export 'src/exception.dart' show LamunCRMException;
export 'src/lamun_crm_facade.dart' show LamunCRM;
export 'src/models.dart' show LamunContact, LamunSession, LamunUser;
export 'src/navigation.dart' show LamunNavigation, decideNavigation, isSameOrigin;
export 'src/platform_info.dart'
    show
        DefaultLamunPlatformInfo,
        LamunAppIdentity,
        LamunPlatformInfo,
        StaticLamunPlatformInfo,
        normalizeCertFingerprint;
export 'src/storage.dart' show LamunStorage, MemoryLamunStorage, SharedPreferencesLamunStorage;
