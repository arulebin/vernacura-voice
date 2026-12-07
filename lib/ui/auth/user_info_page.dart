import 'package:vernacura/data/database_service/user_database_service.dart';
import 'package:vernacura/data/learning/child_profile.dart';
import 'package:vernacura/logic/comfort_settings.dart';
import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/logic/locator.dart';
import 'package:vernacura/ui/auth/auth_shell.dart';
import 'package:vernacura/ui/design/components.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:go_router/go_router.dart';

/// Step 2 of 2: about the child. Creates the account.
///
/// The answers are stored in the original `gender` / `aphasiaType` /
/// `severityLevel` fields (see [ChildProfile]) so no data migrates.
class UserInfoPage extends StatefulWidget {
  const UserInfoPage({super.key, required this.phone, required this.password});

  final String phone;
  final String password;

  @override
  State<UserInfoPage> createState() => _UserInfoPageState();
}

class _UserInfoPageState extends State<UserInfoPage> {
  final _form = GlobalKey<FormState>();
  final _name = TextEditingController();
  final _age = TextEditingController();
  String? _gender;
  String _type = 'Not sure';
  String? _severity;
  bool _consent = false;
  bool _loading = false;

  /// Bump when the consent text below changes.
  static const consentVersion = '2026-11-05';
  String? _error;

  @override
  void dispose() {
    _name.dispose();
    _age.dispose();
    super.dispose();
  }

  Future<void> _create() async {
    if (widget.phone.isEmpty) {
      context.go('/signup'); // Deep-linked without step 1.
      return;
    }
    if (!_form.currentState!.validate()) return;
    if (_gender == null || _severity == null) {
      setState(
        () => _error = tr(
          'Please answer every question above.',
          'மேலே உள்ள அனைத்துக் கேள்விகளுக்கும் பதிலளிக்கவும்.',
        ),
      );
      return;
    }
    if (!_consent) {
      setState(
        () => _error = tr(
          'Please tick the box to agree before creating the account.',
          'கணக்கை உருவாக்கும் முன் ஒப்புதல் பெட்டியைத் தேர்வு செய்யவும்.',
        ),
      );
      return;
    }
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final created = await Locator.userDatabaseService.signUp(
        phone: widget.phone,
        password: widget.password,
        name: _name.text.trim(),
        age: int.tryParse(_age.text.trim()) ?? 0,
        gender: _gender!,
        aphasiaType: _type,
        severityLevel: _severity!,
      );
      await Locator.userDatabaseService.recordParentConsent(
        created.uid,
        version: consentVersion,
      );
      // A parent always practises alongside the child: start every new
      // account with the hand-over screen and helper log switched on.
      ComfortSettings.instance.assistedMode.value = true;
      if (mounted) context.go('/home');
    } on AuthFailure catch (e) {
      setState(() => _error = e.message);
    } catch (_) {
      setState(
        () => _error = tr(
          'Could not create the account. Please try again.',
          'கணக்கை உருவாக்க முடியவில்லை.',
        ),
      );
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return AuthShell(
      title: tr('About your child', 'உங்கள் குழந்தையைப் பற்றி'),
      subtitle: tr(
        'Step 2 of 2 · This helps us pick the right exercises.',
        'படி 2/2 · சரியான பயிற்சிகளைத் தேர்ந்தெடுக்க உதவும்.',
      ),
      footer: [
        Center(
          child: AphButton.ghost(
            label: tr('Back', 'பின் செல்'),
            icon: Icons.arrow_back_rounded,
            onPressed: () => context.go('/signup'),
          ),
        ),
      ],
      children: [
        Form(
          key: _form,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              const StepProgress(current: 2, total: 2),
              const Gap(AphSpace.lg),
              AphTextField(
                controller: _name,
                label: tr("Child's name", 'குழந்தையின் பெயர்'),
                icon: Icons.badge_rounded,
                textCapitalization: TextCapitalization.words,
                validator: (v) => (v ?? '').trim().length < 2
                    ? tr('Please enter a name.', 'பெயரை உள்ளிடவும்.')
                    : null,
              ),
              const Gap(AphSpace.md),
              AphTextField(
                controller: _age,
                label: tr('Age in years', 'வயது (ஆண்டுகள்)'),
                icon: Icons.cake_rounded,
                keyboardType: TextInputType.number,
                inputFormatters: [
                  FilteringTextInputFormatter.digitsOnly,
                  LengthLimitingTextInputFormatter(2),
                ],
                validator: (v) {
                  final n = int.tryParse(v ?? '');
                  return n == null || n < 2 || n > 18
                      ? tr(
                          'Enter an age between 2 and 18.',
                          '2 முதல் 18 வரை வயதை உள்ளிடவும்.',
                        )
                      : null;
                },
              ),
              const Gap(AphSpace.lg),
              ChoiceGroup<String>(
                label: tr('Your child is a', 'உங்கள் குழந்தை'),
                options: [
                  for (final g in ChildProfile.genders)
                    (g, ChildProfile.gender(g), null),
                ],
                value: _gender,
                onChanged: (v) => setState(() => _gender = v),
              ),
              const Gap(AphSpace.lg),
              ChoiceGroup<String>(
                label: tr(
                  'What worries you most about their speech?',
                  'குழந்தையின் பேச்சில் உங்களுக்கு எது அதிகம் கவலை தருகிறது?',
                ),
                helper: tr(
                  '"Not sure" is fine — the sound check will help.',
                  '"தெரியவில்லை" என்றும் சொல்லலாம் — ஒலிப் பரிசோதனை உதவும்.',
                ),
                options: [
                  for (final c in ChildProfile.concerns)
                    (c, ChildProfile.concern(c), null),
                ],
                value: _type,
                onChanged: (v) => setState(() => _type = v),
              ),
              const Gap(AphSpace.lg),
              ChoiceGroup<String>(
                label: tr(
                  'How easily do others understand them?',
                  'மற்றவர்களுக்குக் குழந்தையின் பேச்சு எவ்வளவு புரிகிறது?',
                ),
                options: [
                  for (final c in ChildProfile.clarities)
                    (c, ChildProfile.clarity(c), null),
                ],
                value: _severity,
                onChanged: (v) => setState(() => _severity = v),
              ),
              const Gap(AphSpace.lg),
              AphCard(
                padding: const EdgeInsets.symmetric(
                  horizontal: AphSpace.xs,
                  vertical: AphSpace.xs,
                ),
                // Transparent Material so the tile's ink isn't hidden by the
                // card's decoration (Flutter asserts on that).
                child: Material(
                  type: MaterialType.transparency,
                  child: CheckboxListTile(
                    key: const Key('parent-consent'),
                    value: _consent,
                    onChanged: (v) => setState(() => _consent = v ?? false),
                    controlAffinity: ListTileControlAffinity.leading,
                    contentPadding: const EdgeInsets.symmetric(
                      horizontal: AphSpace.xs,
                    ),
                    title: Text(
                      tr(
                        "I am this child's parent or guardian, and I agree",
                        'நான் இந்தக் குழந்தையின் பெற்றோர் / பாதுகாவலர், நான் ஒப்புக்கொள்கிறேன்',
                      ),
                    ),
                    subtitle: Text(
                      tr(
                        "Vernacura saves your child's name, age and practice results to show progress, and shares them only with the therapist you link. "
                            'Family Voice recordings stay on this phone. You can delete the account at any time from Me.',
                        'முன்னேற்றத்தைக் காட்ட குழந்தையின் பெயர், வயது, பயிற்சி முடிவுகளை Vernacura சேமிக்கிறது; நீங்கள் இணைக்கும் சிகிச்சையாளருடன் மட்டுமே பகிரப்படும். '
                            'குடும்பக் குரல் பதிவுகள் இந்தத் தொலைபேசியிலேயே இருக்கும். "நான்" பக்கத்தில் எப்போது வேண்டுமானாலும் கணக்கை நீக்கலாம்.',
                      ),
                    ),
                  ),
                ),
              ),
              if (_error != null) ...[
                const Gap(AphSpace.md),
                FeedbackBanner(tone: FeedbackTone.error, title: _error!),
              ],
              const Gap(AphSpace.lg),
              AphButton(
                label: tr('Create account', 'கணக்கை உருவாக்கு'),
                icon: Icons.check_rounded,
                loading: _loading,
                onPressed: _create,
              ),
            ],
          ),
        ),
      ],
    );
  }
}
