/// What the chat web view does with a navigation request.
enum LamunNavigation {
  /// Load it in the web view (the CRM origin).
  allow,

  /// Cancel it and open the URL in the system browser / matching app.
  external,

  /// Cancel it.
  block,
}

const _externalSchemes = {'http', 'https', 'mailto', 'tel', 'sms'};

/// Navigation policy of the chat screen: only the CRM origin ([base]) loads
/// inside the web view. Links elsewhere open externally when the user follows
/// them in the main frame; everything else is blocked.
LamunNavigation decideNavigation(Uri base, String url, {bool isMainFrame = true}) {
  final u = Uri.tryParse(url);
  if (u == null) return LamunNavigation.block;
  if (url == 'about:blank' || url == 'about:srcdoc') return LamunNavigation.allow;
  if (isSameOrigin(base, u)) return LamunNavigation.allow;
  if (isMainFrame && _externalSchemes.contains(u.scheme.toLowerCase())) {
    return LamunNavigation.external;
  }
  return LamunNavigation.block;
}

/// Whether [a] and [b] share scheme, host and port.
bool isSameOrigin(Uri a, Uri b) =>
    a.scheme.toLowerCase() == b.scheme.toLowerCase() &&
    a.host.toLowerCase() == b.host.toLowerCase() &&
    a.port == b.port &&
    (a.scheme == 'http' || a.scheme == 'https');
