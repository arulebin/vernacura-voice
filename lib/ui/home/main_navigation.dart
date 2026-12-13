import 'package:vernacura/logic/language_service.dart';
import 'package:vernacura/ui/care/care_team_page.dart';
import 'package:vernacura/ui/design/components.dart';
import 'package:vernacura/ui/home/home_page.dart';
import 'package:vernacura/ui/home/voice_nav_button.dart';
import 'package:vernacura/ui/practice/practice_hub_page.dart';
import 'package:vernacura/ui/profile/profile_page.dart';
import 'package:vernacura/ui/progress/progress_page.dart';
import 'package:flutter/material.dart';

/// Patient shell: five labelled tabs (Material/HIG maximum).
class MainNavigation extends StatefulWidget {
  const MainNavigation({super.key});

  /// Lets child pages switch tabs (e.g. "See all exercises" on Today).
  static void goTo(BuildContext context, int tab) =>
      context.findAncestorStateOfType<_MainNavigationState>()?._select(tab);

  static const today = 0, practice = 1, progress = 2, care = 3, profile = 4;

  @override
  State<MainNavigation> createState() => _MainNavigationState();
}

class _MainNavigationState extends State<MainNavigation> {
  int _index = 0;

  void _select(int i) {
    if (mounted) setState(() => _index = i);
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      // IndexedStack keeps each tab's scroll position and state.
      // Room at the end of each tab for the voice buttons below.
      body: FabClearance(
        height: 150,
        child: IndexedStack(
          index: _index,
          children: const [
            HomePage(),
            PracticeHubPage(),
            ProgressPage(),
            CareTeamPage(),
            ProfilePage(),
          ],
        ),
      ),
      // Everything on these tabs can be reached by voice as well as by tap.
      floatingActionButton: VoiceNavButton(
        onSelectTab: _select,
        currentTab: () => _index,
      ),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: _select,
        destinations: [
          NavigationDestination(
            icon: const Icon(Icons.wb_sunny_outlined),
            selectedIcon: const Icon(Icons.wb_sunny_rounded),
            label: tr('Today', 'இன்று'),
          ),
          NavigationDestination(
            icon: const Icon(Icons.record_voice_over_outlined),
            selectedIcon: const Icon(Icons.record_voice_over_rounded),
            label: tr('Practice', 'பயிற்சி'),
          ),
          NavigationDestination(
            icon: const Icon(Icons.insights_outlined),
            selectedIcon: const Icon(Icons.insights_rounded),
            label: tr('Progress', 'வளர்ச்சி'),
          ),
          NavigationDestination(
            icon: const Icon(Icons.medical_services_outlined),
            selectedIcon: const Icon(Icons.medical_services_rounded),
            label: tr('Care team', 'சிகிச்சை'),
          ),
          NavigationDestination(
            icon: const Icon(Icons.person_outline_rounded),
            selectedIcon: const Icon(Icons.person_rounded),
            label: tr('Me', 'நான்'),
          ),
        ],
      ),
    );
  }
}
