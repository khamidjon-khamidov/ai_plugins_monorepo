/// Drop-in Flutter RenderObject + Widget tree exporter for Design Board Figma Dev Mode.
///
/// Usage inside `integration_test/screenshots_test.dart` (right next to `shot(name)`):
///   final json = exportDesignBoardLayers(screenId: name, pixelRatio: view.devicePixelRatio);
///   // Save alongside `design/screenshots/layers/$name.json` (same schema as web capture-cdp.mjs).
///
/// `sync-goal-tracker.mjs` automatically picks up `design/screenshots/layers/<screen>.json`
/// and enables hoverable widget boxes, redlines, and widget-aware commands in Design Board.

import 'dart:convert';
import 'package:flutter/rendering.dart';
import 'package:flutter/widgets.dart';

String exportDesignBoardLayers({
  required String screenId,
  required double width,
  required double height,
  double pixelRatio = 1.0,
}) {
  final binding = WidgetsBinding.instance;
  final root = binding.rootElement;
  if (root == null) {
    return jsonEncode({
      'version': 1,
      'screenId': screenId,
      'width': width.round(),
      'height': height.round(),
      'capturedAt': DateTime.now().toIso8601String(),
      'nodeCount': 0,
      'nodes': <Object>[],
    });
  }

  var seq = 1;
  var total = 0;
  const maxNodes = 220;

  bool isInterestingWidget(Widget w) {
    final name = w.runtimeType.toString();
    if (name.startsWith('_') || name.startsWith('Raw')) return false;
    return w is Text ||
        w is Icon ||
        w is Image ||
        w is TextField ||
        name.contains('Card') ||
        name.contains('Button') ||
        name.contains('Sheet') ||
        name.contains('Bar') ||
        name.contains('Tile') ||
        name.contains('Page') ||
        name.contains('Tab') ||
        name.contains('Chip');
  }

  List<Map<String, dynamic>> walk(Element el, List<String> compStack) {
    if (total >= maxNodes) return const [];
    final widget = el.widget;
    final wName = widget.runtimeType.toString();
    final nextStack = isInterestingWidget(widget)
        ? [...compStack, wName].take(4).toList()
        : compStack;

    final children = <Map<String, dynamic>>[];
    el.visitChildren((child) {
      children.addAll(walk(child, nextStack));
    });

    if (!isInterestingWidget(widget)) return children;
    final ro = el.renderObject;
    if (ro is! RenderBox || !ro.hasSize || !ro.attached) return children;

    final offset = ro.localToGlobal(Offset.zero);
    final w = (ro.size.width * pixelRatio).round();
    final h = (ro.size.height * pixelRatio).round();
    if (w < 6 || h < 6) return children;

    total++;
    String? text;
    final styles = <String, dynamic>{};
    if (widget is Text) {
      text = (widget.data ?? widget.textSpan?.toPlainText() ?? '').trim();
      final s = widget.style;
      if (s?.fontSize != null) styles['fontSize'] = '${s!.fontSize!.round()}px';
      if (s?.fontWeight != null) styles['fontWeight'] = '${(s!.fontWeight!.index + 1) * 100}';
      if (s?.color != null) {
        styles['color'] = '#${(s!.color!.toARGB32() & 0xFFFFFF).toRadixString(16).padLeft(6, '0')}';
      }
    }

    final kind = widget is Text
        ? 'text'
        : widget is Image || widget is Icon
            ? 'image'
            : wName.contains('Button')
                ? 'button'
                : widget is TextField
                    ? 'input'
                    : 'component';

    return [
      {
        'id': 'n${seq++}',
        'name': text != null && text.isNotEmpty ? text.substring(0, text.length.clamp(0, 44)) : wName,
        'component': wName,
        'componentPath': nextStack,
        'tag': wName,
        'kind': kind,
        if (text != null && text.isNotEmpty) 'text': text.substring(0, text.length.clamp(0, 80)),
        'rect': {
          'x': (offset.dx * pixelRatio).round(),
          'y': (offset.dy * pixelRatio).round(),
          'w': w,
          'h': h,
        },
        'styles': styles,
        if (children.isNotEmpty) 'children': children,
      },
    ];
  }

  final nodes = walk(root, const []);
  return jsonEncode({
    'version': 1,
    'screenId': screenId,
    'width': width.round(),
    'height': height.round(),
    'capturedAt': DateTime.now().toIso8601String(),
    'nodeCount': total,
    'nodes': nodes,
  });
}
