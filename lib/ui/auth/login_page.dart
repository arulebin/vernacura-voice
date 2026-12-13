import 'package:vernacura/data/database_service/user_database_service.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/locator.dart';
import 'package:vernacura/logic/speech_service.dart';
import 'package:vernacura/logic/spoken_digits.dart';
import 'package:vernacura/ui/auth/auth_shell.dart';
import 'package:vernacura/ui/design/components.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

class LoginPage extends StatefulWidget {
  const LoginPage({super.key});

  @override
  State<LoginPage> createState() => _LoginPageState();
}

class _LoginPageState extends State<LoginPage> {
  final _form = GlobalKey<FormState>();
  final _phone = TextEditingController();
  final _password = TextEditingController();
  bool _loading = false;
  bool _dictating = false;
  String? _error;

  @override
  void dispose() {
    if (_dictating) SpeechService.shared.stopListening();
    _phone.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _login() async {
    if (!_form.currentState!.validate()) return;
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      await Locator.userDatabaseService.login(
        phone: normalisePhone(_phone.text),
        password: _password.text,
      );
      TextInput.finishAutofillContext();
      if (mounted) context.go('/home');
    } on AuthFailure catch (e) {
      setState(() => _error = e.message);
    } catch (_) {
      setState(() => _error = tr('Could not sign in. Check your internet and try again.',
          'உள்நுழைய முடியவில்லை.'));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  /// Fills the mobile number from spoken digits ("nine eight ...",
  /// "ஒன்பது எட்டு ..."), then reads it back. Only the phone number: the
  /// password is never taken by voice.
  Future<void> _dictatePhone() async {
    final speech = SpeechService.shared;
    if (_dictating) {
      await speech.stopListening();
      return;
    }
    setState(() => _dictating = true);
    var heard = '';
    try {
      heard = await speech.startListening(maxDuration: 20, pauseSeconds: 4);
      if (heard.trim().isEmpty) heard = speech.partial.value;
    } catch (_) {
      heard = '';
    }
    if (!mounted) return;
    setState(() => _dictating = false);
    final digits = spokenDigits(heard);
    if (digits.isEmpty) {
      showAphSnack(
        context,
        tr("Didn't catch the number. Try again or type it.",
            'எண் கேட்கவில்லை. மீண்டும் சொல்லுங்கள் அல்லது தட்டச்சு செய்யுங்கள்.'),
        tone: FeedbackTone.warning,
      );
      return;
    }
    _phone.text = digits;
    speech.speakText(tr('Number: ${digits.split('').join(' ')}',
        'எண்: ${digits.split('').join(' ')}'));
  }

  @override
  Widget build(BuildContext context) {
    return AuthShell(
      title: tr('Welcome back', 'மீண்டும் வருக'),
      subtitle: tr('Sign in to continue your practice.', 'பயிற்சியைத் தொடர உள்நுழையுங்கள்.'),
      footer: [
        AphButton.secondary(
          label: tr('Create a new account', 'புதிய கணக்கு உருவாக்கு'),
          icon: Icons.person_add_alt_1_rounded,
          onPressed: () => context.go('/signup'),
        ),
        const Gap(AphSpace.sm),
        Center(
          child: AphButton.ghost(
            label: tr('I am a therapist', 'நான் சிகிச்சையாளர்'),
            icon: Icons.medical_services_outlined,
            onPressed: () => context.go('/therapist'),
          ),
        ),
      ],
      children: [
        Center(
          child: ReadAloudButton(
            key: const ValueKey('login_read_aloud'),
            text: tr(
                'Welcome back. Type or say your mobile number, then type your password and tap Sign in.',
                'மீண்டும் வருக. உங்கள் மொபைல் எண்ணைத் தட்டச்சு செய்யுங்கள் அல்லது சொல்லுங்கள், பிறகு கடவுச்சொல்லைத் தட்டச்சு செய்து உள்நுழை தட்டுங்கள்.'),
            label: tr('Listen', 'கேளுங்கள்'),
            autoPlay: true,
          ),
        ),
        const Gap(AphSpace.md),
        AutofillGroup(
          child: Form(
            key: _form,
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AphTextField(
                  controller: _phone,
                  label: tr('Mobile number', 'மொபைல் எண்'),
                  hint: '98765 43210',
                  icon: Icons.phone_rounded,
                  keyboardType: TextInputType.phone,
                  autofillHints: const [AutofillHints.telephoneNumberNational],
                  inputFormatters: [
                    FilteringTextInputFormatter.allow(RegExp(r'[0-9 ]')),
                    LengthLimitingTextInputFormatter(12),
                  ],
                  validator: validatePhone,
                ),
                Align(
                  alignment: Alignment.centerLeft,
                  child: AphButton.ghost(
                    key: const ValueKey('login_say_phone'),
                    label: _dictating
                        ? tr('Listening… say the digits', 'கேட்கிறேன்… எண்களைச் சொல்லுங்கள்')
                        : tr('Say the number', 'எண்ணைச் சொல்லுங்கள்'),
                    icon: _dictating ? Icons.graphic_eq_rounded : Icons.mic_rounded,
                    onPressed: _dictatePhone,
                  ),
                ),
                const Gap(AphSpace.md),
                AphTextField(
                  controller: _password,
                  label: tr('Password', 'கடவுச்சொல்'),
                  icon: Icons.lock_rounded,
                  obscure: true,
                  autofillHints: const [AutofillHints.password],
                  textInputAction: TextInputAction.done,
                  validator: validatePassword,
                  onSubmitted: (_) => _login(),
                ),
                if (_error != null) ...[
                  const Gap(AphSpace.md),
                  FeedbackBanner(tone: FeedbackTone.error, title: _error!),
                ],
                const Gap(AphSpace.lg),
                AphButton(
                  label: tr('Sign in', 'உள்நுழை'),
                  icon: Icons.login_rounded,
                  loading: _loading,
                  onPressed: _login,
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }
}
