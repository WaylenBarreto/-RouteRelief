import 'package:flutter/material.dart';

Widget buildEmbedded3DView({required String url}) {
  return Center(
    child: Padding(
      padding: const EdgeInsets.all(24),
      child: Text(
        'Embedded 3D simulation is available on Chrome/Web and Android.\nURL: $url',
        textAlign: TextAlign.center,
      ),
    ),
  );
}
