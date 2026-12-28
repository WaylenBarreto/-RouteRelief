import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:webview_flutter/webview_flutter.dart';

Widget buildEmbedded3DView({required String url}) {
  if (defaultTargetPlatform != TargetPlatform.android &&
      defaultTargetPlatform != TargetPlatform.iOS) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: Text(
          'Embedded 3D WebView is available on Android, iOS, and Chrome/Web.\nOpen in browser: $url',
          textAlign: TextAlign.center,
        ),
      ),
    );
  }
  return _AndroidWeb3DView(url: url);
}

class _AndroidWeb3DView extends StatefulWidget {
  const _AndroidWeb3DView({required this.url});

  final String url;

  @override
  State<_AndroidWeb3DView> createState() => _AndroidWeb3DViewState();
}

class _AndroidWeb3DViewState extends State<_AndroidWeb3DView> {
  late final WebViewController _controller;
  bool _loading = true;
  String? _error;

  @override
  void initState() {
    super.initState();
    _controller = WebViewController()
      ..setJavaScriptMode(JavaScriptMode.unrestricted)
      ..setBackgroundColor(const Color(0xFF080D14))
      ..setNavigationDelegate(
        NavigationDelegate(
          onPageFinished: (_) {
            if (mounted) setState(() => _loading = false);
          },
          onWebResourceError: (err) {
            if (mounted) {
              setState(() {
                _loading = false;
                _error = err.description;
              });
            }
          },
        ),
      )
      ..loadRequest(Uri.parse(widget.url));
  }

  @override
  Widget build(BuildContext context) {
    return Stack(
      children: [
        WebViewWidget(controller: _controller),
        if (_loading)
          const Center(child: CircularProgressIndicator()),
        if (_error != null)
          Center(
            child: Padding(
              padding: const EdgeInsets.all(24),
              child: Text(
                'Could not load 3D simulation view:\n$_error\n\nEnsure backend/web is built and the server is running.',
                textAlign: TextAlign.center,
              ),
            ),
          ),
      ],
    );
  }
}
