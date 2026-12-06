import 'package:vernacura/data/vernacura_api_service.dart';
import 'package:vernacura/data/database_service/booking_database_service.dart';
import 'package:vernacura/data/database_service/user_database_service.dart';
import 'package:flutter/foundation.dart';
import 'package:get_it/get_it.dart';

final locator = GetIt.instance;

class Locator extends ChangeNotifier {
  Locator._internal();
  static final Locator _instance = Locator._internal();
  factory Locator() => _instance;

  static UserDatabaseService get userDatabaseService =>
      userDatabaseServiceInstance;
  static BookingDatabaseService get bookingDatabaseService =>
      bookingDatabaseServiceInstance;
  static VernacuraApiService get vernacuraApiService => vernacuraApiServiceInstance;

  static late UserDatabaseService userDatabaseServiceInstance;
  static late BookingDatabaseService bookingDatabaseServiceInstance;
  static late VernacuraApiService vernacuraApiServiceInstance;

  static void setUpServices() {
    if (!GetIt.instance.isRegistered<Locator>()) {
      GetIt.instance.registerSingleton<Locator>(Locator());
    }
    GetIt.instance.registerLazySingleton<UserDatabaseService>(
      () => UserDatabaseService(),
    );
    GetIt.instance.registerLazySingleton<BookingDatabaseService>(
      () => BookingDatabaseService(),
    );
    GetIt.instance.registerLazySingleton<VernacuraApiService>(
      () => VernacuraApiService(),
    );

    userDatabaseServiceInstance = GetIt.instance<UserDatabaseService>();
    bookingDatabaseServiceInstance = GetIt.instance<BookingDatabaseService>();
    vernacuraApiServiceInstance = GetIt.instance<VernacuraApiService>();
  }

  static Locator get instance => GetIt.I<Locator>();
}
