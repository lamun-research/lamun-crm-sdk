import 'dart:async';
import 'dart:math' as math;

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:webview_flutter/webview_flutter.dart';

import 'bridge.dart';
import 'client.dart';
import 'navigation.dart';

const _bg = Color(0xFFFFFFFF);
const _accent = Color(0xFF0F766E);

/// Full-screen chat: the hosted page `<baseUrl>/chat.html` in a web view.
///
/// Usually shown with `LamunCRM.open(context)`; can also be embedded in your
/// own route. Built from `widgets` only, so it works in Material and
/// Cupertino apps alike.
class LamunChatPage extends StatefulWidget {
  /// Creates the chat screen for [client].
  const LamunChatPage({super.key, required this.client, this.onClose});

  /// Client providing the session.
  final LamunCRMClient client;

  /// Called when the page asks to close. Default: pop the current route.
  final VoidCallback? onClose;

  /// A full-screen route sliding up from the bottom.
  static Route<void> route(LamunCRMClient client) => PageRouteBuilder<void>(
        settings: const RouteSettings(name: 'lamun_crm_chat'),
        pageBuilder: (_, _, _) => LamunChatPage(client: client),
        transitionsBuilder: (_, animation, _, child) => SlideTransition(
          position: Tween(begin: const Offset(0, 1), end: Offset.zero)
              .chain(CurveTween(curve: Curves.easeOutCubic))
              .animate(animation),
          child: child,
        ),
      );

  @override
  State<LamunChatPage> createState() => _LamunChatPageState();
}

class _LamunChatPageState extends State<LamunChatPage> {
  late final WebViewController _controller;
  late final LamunBridge _bridge;
  late final Uri _base;
  bool _loading = true;
  Object? _error;

  @override
  void initState() {
    super.initState();
    _base = Uri.parse(widget.client.baseUrl);
    _controller = WebViewController();
    _bridge = LamunBridge(
      client: widget.client,
      runJavaScript: _controller.runJavaScript,
      onClose: _close,
      onReady: () {
        if (mounted) setState(() => _loading = false);
      },
      onError: (e) => debugPrint('LamunCRM: $e'),
    );
    unawaited(_setup());
  }

  Future<void> _setup() async {
    await _controller.setJavaScriptMode(JavaScriptMode.unrestricted);
    await _controller.setBackgroundColor(_bg);
    await _controller.addJavaScriptChannel(
      lamunBridgeChannel,
      onMessageReceived: (m) => unawaited(_bridge.handle(m.message)),
    );
    await _controller.setNavigationDelegate(NavigationDelegate(
      onNavigationRequest: (req) {
        switch (decideNavigation(_base, req.url, isMainFrame: req.isMainFrame)) {
          case LamunNavigation.allow:
            return NavigationDecision.navigate;
          case LamunNavigation.external:
            unawaited(_openExternal(req.url));
            return NavigationDecision.prevent;
          case LamunNavigation.block:
            return NavigationDecision.prevent;
        }
      },
      onPageFinished: (_) {
        if (mounted) setState(() => _loading = false);
      },
      onWebResourceError: (err) {
        if ((err.isForMainFrame ?? false) && mounted) setState(() => _error = err.description);
      },
    ));
    await _load();
  }

  Future<void> _load() async {
    if (!mounted) return;
    setState(() {
      _error = null;
      _loading = true;
    });
    try {
      final uri = await widget.client.chatUri();
      _bridge.pageToken = widget.client.token;
      await _controller.loadRequest(uri);
    } catch (e) {
      debugPrint('LamunCRM: $e');
      if (mounted) setState(() => _error = e);
    }
  }

  Future<void> _openExternal(String url) async {
    try {
      await launchUrl(Uri.parse(url), mode: LaunchMode.externalApplication);
    } catch (e) {
      debugPrint('LamunCRM: cannot open $url: $e');
    }
  }

  void _close() {
    if (!mounted) return;
    if (widget.onClose != null) {
      widget.onClose!();
    } else {
      unawaited(Navigator.of(context).maybePop());
    }
  }

  @override
  Widget build(BuildContext context) {
    final error = _error;
    return ColoredBox(
      color: _bg,
      child: SafeArea(
        child: error != null
            ? _ErrorView(
                onRetry: () => unawaited(_load()),
                onClose: _close,
                locale: widget.client.locale,
                detail: kDebugMode ? error.toString() : null,
              )
            : Stack(
                children: [
                  WebViewWidget(controller: _controller),
                  if (_loading) const Center(child: _Spinner()),
                ],
              ),
      ),
    );
  }
}

class _ErrorView extends StatelessWidget {
  const _ErrorView({required this.onRetry, required this.onClose, required this.locale, this.detail});

  final VoidCallback onRetry;
  final VoidCallback onClose;
  final String locale;
  final String? detail;

  @override
  Widget build(BuildContext context) {
    final en = locale == 'en';
    const text = TextStyle(color: Color(0xFF1F2937), fontSize: 16, decoration: TextDecoration.none);
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            Text(en ? 'Chat could not be loaded.' : 'Chat tidak dapat dimuat.', textAlign: TextAlign.center, style: text),
            if (detail != null) ...[
              const SizedBox(height: 8),
              Text(detail!, textAlign: TextAlign.center, style: text.copyWith(fontSize: 12, color: const Color(0xFF6B7280))),
            ],
            const SizedBox(height: 20),
            _Button(label: en ? 'Try again' : 'Coba lagi', onTap: onRetry, filled: true),
            const SizedBox(height: 8),
            _Button(label: en ? 'Close' : 'Tutup', onTap: onClose),
          ],
        ),
      ),
    );
  }
}

class _Button extends StatelessWidget {
  const _Button({required this.label, required this.onTap, this.filled = false});

  final String label;
  final VoidCallback onTap;
  final bool filled;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      button: true,
      child: GestureDetector(
        onTap: onTap,
        behavior: HitTestBehavior.opaque,
        child: Container(
          constraints: const BoxConstraints(minWidth: 160, minHeight: 44),
          alignment: Alignment.center,
          padding: const EdgeInsets.symmetric(horizontal: 20),
          decoration: BoxDecoration(
            color: filled ? _accent : null,
            borderRadius: BorderRadius.circular(22),
          ),
          child: Text(
            label,
            style: TextStyle(
              color: filled ? _bg : _accent,
              fontSize: 15,
              fontWeight: FontWeight.w600,
              decoration: TextDecoration.none,
            ),
          ),
        ),
      ),
    );
  }
}

class _Spinner extends StatefulWidget {
  const _Spinner();

  @override
  State<_Spinner> createState() => _SpinnerState();
}

class _SpinnerState extends State<_Spinner> with SingleTickerProviderStateMixin {
  late final AnimationController _c = AnimationController(vsync: this, duration: const Duration(milliseconds: 900))
    ..repeat();

  @override
  void dispose() {
    _c.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => RotationTransition(
        turns: _c,
        child: const SizedBox(width: 32, height: 32, child: CustomPaint(painter: _ArcPainter())),
      );
}

class _ArcPainter extends CustomPainter {
  const _ArcPainter();

  @override
  void paint(Canvas canvas, Size size) {
    final paint = Paint()
      ..color = _accent
      ..style = PaintingStyle.stroke
      ..strokeWidth = 3
      ..strokeCap = StrokeCap.round;
    canvas.drawArc(Offset.zero & size, 0, math.pi * 1.5, false, paint);
  }

  @override
  bool shouldRepaint(_ArcPainter oldDelegate) => false;
}
