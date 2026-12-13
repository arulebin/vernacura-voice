import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:vernacura/ui/design/components.dart';
import 'package:vernacura/ui/home/voice_nav_button.dart' show showVoiceHelpSheet;

Widget _app(Future<void> Function(BuildContext) onPressed) => MaterialApp(
      home: Builder(
        builder: (context) => Scaffold(
          body: Center(
            child: ElevatedButton(
              onPressed: () => onPressed(context),
              child: const Text('open'),
            ),
          ),
        ),
      ),
    );

void main() {
  tearDown(() => AskYesNoVoice.debugVoice = null);

  testWidgets('tap path: Yes and No buttons answer', (tester) async {
    // Voice never answers.
    final never = Completer<bool?>();
    final spoken = <String>[];
    AskYesNoVoice.debugVoice = (s, {required allowYes}) {
      spoken.add(s);
      return never.future;
    };
    bool? result;
    await tester.pumpWidget(_app((c) async {
      result = await askYesNo(c, 'Save this?', message: 'It stays on the phone.');
    }));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.byKey(const ValueKey('ask_yes_no')), findsOneWidget);
    expect(spoken.single, contains('Save this?'));
    expect(spoken.single, contains('Say yes or no.'));
    await tester.tap(find.byKey(const ValueKey('ask_yes')));
    await tester.pumpAndSettle();
    expect(result, isTrue);

    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(const ValueKey('ask_no')));
    await tester.pumpAndSettle();
    expect(result, isFalse);
  });

  testWidgets('voice path: a spoken yes answers', (tester) async {
    AskYesNoVoice.debugVoice = (s, {required allowYes}) async => true;
    bool? result;
    await tester.pumpWidget(_app((c) async {
      result = await confirmDialog(c,
          title: 'Stop practising?', message: 'Saved.', confirm: 'Stop', cancel: 'Keep going');
    }));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(result, isTrue);
    expect(find.byKey(const ValueKey('ask_yes_no')), findsNothing);
  });

  testWidgets('voice path: a spoken no answers', (tester) async {
    AskYesNoVoice.debugVoice = (s, {required allowYes}) async => false;
    bool? result;
    await tester.pumpWidget(_app((c) async {
      result = await askYesNo(c, 'Send to the therapist?');
    }));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(result, isFalse);
  });

  testWidgets('destructive: voice may only say no; yes needs a tap',
      (tester) async {
    bool? allowed;
    final never = Completer<bool?>();
    AskYesNoVoice.debugVoice = (s, {required allowYes}) {
      allowed = allowYes;
      return never.future;
    };
    bool? result;
    await tester.pumpWidget(_app((c) async {
      result = await confirmDialog(c,
          title: 'Delete everything?', message: 'Cannot be undone.',
          confirm: 'Delete', destructive: true);
    }));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(allowed, isFalse);
    expect(find.text('Delete'), findsOneWidget);
    await tester.tap(find.text('Delete'));
    await tester.pumpAndSettle();
    expect(result, isTrue);
  });

  testWidgets('nothing heard: the buttons still work', (tester) async {
    AskYesNoVoice.debugVoice = (s, {required allowYes}) async => null;
    bool? result;
    await tester.pumpWidget(_app((c) async {
      result = await askYesNo(c, 'Save?');
    }));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.text('Tap your answer.'), findsOneWidget);
    await tester.tap(find.byKey(const ValueKey('ask_no')));
    await tester.pumpAndSettle();
    expect(result, isFalse);
  });

  testWidgets('"What can I say?" sheet lists phrases', (tester) async {
    await tester.pumpWidget(_app((c) => showVoiceHelpSheet(c)));
    await tester.tap(find.text('open'));
    await tester.pumpAndSettle();
    expect(find.text('What can I say?'), findsOneWidget);
    expect(find.textContaining('Start practice'), findsWidgets);
    await tester.scrollUntilVisible(
        find.textContaining('இன்னொரு தடவ கேளு'), 200,
        scrollable: find.byType(Scrollable).last);
    expect(find.textContaining('இன்னொரு தடவ கேளு'), findsOneWidget);
  });
}
