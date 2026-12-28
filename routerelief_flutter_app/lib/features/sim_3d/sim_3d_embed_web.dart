import 'dart:ui_web' as ui_web;

import 'package:flutter/material.dart';
import 'package:web/web.dart' as web;

int _iframeCounter = 0;

Widget buildEmbedded3DView({required String url}) {
  return _Web3DIframe(url: url);
}

class _Web3DIframe extends StatefulWidget {
  const _Web3DIframe({required this.url});

  final String url;

  @override
  State<_Web3DIframe> createState() => _Web3DIframeState();
}

class _Web3DIframeState extends State<_Web3DIframe> {
  late final String _viewType;

  @override
  void initState() {
    super.initState();
    _viewType = 'routerelief-3d-${_iframeCounter++}';
    final targetUrl = widget.url;
    ui_web.platformViewRegistry.registerViewFactory(_viewType, (int _) {
      final iframe = web.HTMLIFrameElement()
        ..src = targetUrl
        ..allowFullscreen = true
        ..loading = 'eager'
        ..allow = 'fullscreen; accelerometer; autoplay; xr-spatial-tracking';
      iframe.style
        ..border = 'none'
        ..display = 'block'
        ..width = '100%'
        ..height = '100%';
      return iframe;
    });
  }

  @override
  Widget build(BuildContext context) {
    return SizedBox.expand(
      child: HtmlElementView(viewType: _viewType),
    );
  }
}
