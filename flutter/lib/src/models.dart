import 'package:flutter/foundation.dart';

/// The visitor as the widget API sees it (`contact` in session responses).
@immutable
class LamunContact {
  /// Creates a contact.
  const LamunContact({required this.id, this.name = '', this.email = '', this.verified = false});

  /// Parses the API object.
  factory LamunContact.fromJson(Map<String, dynamic> j) => LamunContact(
        id: j['id'] as String? ?? '',
        name: j['name'] as String? ?? '',
        email: j['email'] as String? ?? '',
        verified: j['verified'] == true,
      );

  /// Contact ID in Lamun CRM.
  final String id;

  /// Display name ('' when unknown).
  final String name;

  /// Email ('' when unknown).
  final String email;

  /// `true` once identified with a valid `user_hash`.
  final bool verified;
}

/// Current session details: the visitor and the app's public configuration.
@immutable
class LamunSession {
  /// Creates a session snapshot.
  const LamunSession({required this.contact, required this.app});

  /// Parses `{contact, app}`.
  factory LamunSession.fromJson(Map<String, dynamic> j) => LamunSession(
        contact: LamunContact.fromJson((j['contact'] as Map?)?.cast<String, dynamic>() ?? const {}),
        app: (j['app'] as Map?)?.cast<String, dynamic>() ?? const {},
      );

  /// The visitor.
  final LamunContact contact;

  /// Public app object: `name`, `platform`, `settings`, `identity_required`, `online`, `logo_url`.
  final Map<String, dynamic> app;

  /// Whether the team is currently online (`app.online`, defaults to `true`).
  bool get online => app['online'] != false;
}

/// A user of your app, vouched for by your server with `user_hash`.
@immutable
class LamunUser {
  /// Creates the identity. [userHash] = hex(HMAC-SHA256(secret key, [id])),
  /// computed on your server.
  const LamunUser({
    required this.id,
    required this.userHash,
    this.name,
    this.email,
    this.phone,
    this.attributes,
  });

  /// Your user ID (`external_id` in the CRM).
  final String id;

  /// hex(HMAC-SHA256(secret key, id)).
  final String userHash;

  /// Optional details shown to the team.
  final String? name;

  /// Optional email.
  final String? email;

  /// Optional phone number.
  final String? phone;

  /// Optional custom attributes (JSON-encodable values).
  final Map<String, Object?>? attributes;

  /// The `user` object of `POST /v1/widget/session`.
  Map<String, Object?> toJson() => {
        'id': id,
        'user_hash': userHash,
        if (name != null) 'name': name,
        if (email != null) 'email': email,
        if (phone != null) 'phone': phone,
        if (attributes != null) 'attributes': attributes,
      };
}
