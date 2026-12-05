import 'package:shared_preferences/shared_preferences.dart';

/// Key/value storage for the visitor's `anon_id` and session token.
abstract class LamunStorage {
  /// Reads a value, `null` when missing.
  Future<String?> read(String key);

  /// Writes a value.
  Future<void> write(String key, String value);

  /// Deletes a value.
  Future<void> delete(String key);
}

/// [LamunStorage] backed by `shared_preferences` (the default).
class SharedPreferencesLamunStorage implements LamunStorage {
  Future<SharedPreferences>? _prefs;
  Future<SharedPreferences> get _p => _prefs ??= SharedPreferences.getInstance();

  @override
  Future<String?> read(String key) async => (await _p).getString(key);

  @override
  Future<void> write(String key, String value) async {
    await (await _p).setString(key, value);
  }

  @override
  Future<void> delete(String key) async {
    await (await _p).remove(key);
  }
}

/// In-memory [LamunStorage] (tests; nothing survives a restart).
class MemoryLamunStorage implements LamunStorage {
  /// Creates the storage, optionally pre-filled.
  MemoryLamunStorage([Map<String, String>? initial]) : values = {...?initial};

  /// Current contents.
  final Map<String, String> values;

  @override
  Future<String?> read(String key) async => values[key];

  @override
  Future<void> write(String key, String value) async => values[key] = value;

  @override
  Future<void> delete(String key) async => values.remove(key);
}
