import 'package:lamun_crm/lamun_crm.dart';
import 'package:material_ui/material_ui.dart';

/// Run with your publishable key:
///
/// ```sh
/// flutter run --dart-define=LAMUN_APP_KEY=pk_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
/// ```
const appKey = String.fromEnvironment('LAMUN_APP_KEY', defaultValue: 'pk_live_ganti_dengan_kunci_anda');

void main() {
  WidgetsFlutterBinding.ensureInitialized();
  LamunCRM.init(appKey: appKey, locale: 'id');
  runApp(const ExampleApp());
}

class ExampleApp extends StatelessWidget {
  const ExampleApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Lamun CRM',
      theme: ThemeData(colorSchemeSeed: const Color(0xFF0F766E)),
      home: const HomePage(),
    );
  }
}

class HomePage extends StatefulWidget {
  const HomePage({super.key});

  @override
  State<HomePage> createState() => _HomePageState();
}

class _HomePageState extends State<HomePage> {
  String? _loggedInAs;
  String _status = '';

  @override
  void initState() {
    super.initState();
    _refreshUnread();
  }

  Future<void> _refreshUnread() async {
    try {
      await LamunCRM.unreadCount();
    } on LamunCRMException catch (e) {
      _show(e);
    }
  }

  /// In a real app the user id and user_hash come from YOUR server after login:
  /// user_hash = hex(HMAC-SHA256(secret key, user id)). Never put the secret key in the app.
  Future<({String id, String userHash, String name})> _fetchIdentityFromYourServer() async {
    return (id: 'user-42', userHash: 'hash-dari-server-anda', name: 'Sari');
  }

  Future<void> _login() async {
    final me = await _fetchIdentityFromYourServer();
    try {
      await LamunCRM.identify(id: me.id, userHash: me.userHash, name: me.name);
      setState(() => _loggedInAs = me.name);
      await LamunCRM.track('login');
    } on LamunCRMException catch (e) {
      _show(e);
    }
  }

  Future<void> _logout() async {
    await LamunCRM.logout();
    setState(() => _loggedInAs = null);
  }

  Future<void> _track() async {
    try {
      await LamunCRM.track('lihat_produk', {'sku': 'KAOS-01', 'harga': 99000});
      _show('Event terkirim');
    } on LamunCRMException catch (e) {
      _show(e);
    }
  }

  void _show(Object message) {
    if (!mounted) return;
    setState(() => _status = message is LamunCRMException ? message.message : '$message');
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      appBar: AppBar(title: const Text('Lamun CRM')),
      floatingActionButton: ValueListenableBuilder<int>(
        valueListenable: LamunCRM.unread,
        builder: (context, unread, _) => FloatingActionButton.extended(
          onPressed: () async {
            await LamunCRM.open(context);
            await _refreshUnread();
          },
          icon: Badge(
            isLabelVisible: unread > 0,
            label: Text('$unread'),
            child: const Icon(Icons.chat_bubble_outline),
          ),
          label: const Text('Chat dengan kami'),
        ),
      ),
      body: ListView(
        padding: const EdgeInsets.all(16),
        children: [
          Text(_loggedInAs == null ? 'Pengunjung anonim' : 'Masuk sebagai $_loggedInAs'),
          const SizedBox(height: 16),
          if (_loggedInAs == null)
            FilledButton(onPressed: _login, child: const Text('Masuk (identify)'))
          else
            OutlinedButton(onPressed: _logout, child: const Text('Keluar (logout)')),
          const SizedBox(height: 8),
          OutlinedButton(onPressed: _track, child: const Text('Kirim event lihat_produk')),
          const SizedBox(height: 16),
          if (_status.isNotEmpty) Text(_status, style: Theme.of(context).textTheme.bodySmall),
        ],
      ),
    );
  }
}
