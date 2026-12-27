-- KosMate Local / Staging Seed Data ONLY
-- PERINGATAN: JANGAN jalankan file ini di lingkungan produksi.
-- Menyediakan 5 akun uji terkonfirmasi email untuk menjalankan `npm.cmd run test:integration`.

DO $$
DECLARE
  v_users JSONB := '[
    {"id":"11111111-1111-4111-8111-111111111101","email":"sec-admin-kos1@kosmate.test","name":"Ani Admin Kos 1"},
    {"id":"11111111-1111-4111-8111-111111111102","email":"sec-member-kos1@kosmate.test","name":"Budi Member Kos 1"},
    {"id":"11111111-1111-4111-8111-111111111103","email":"sec-member2-kos1@kosmate.test","name":"Cici Member Kos 1"},
    {"id":"11111111-1111-4111-8111-111111111104","email":"sec-exmember-kos1@kosmate.test","name":"Dodi ExMember Kos 1"},
    {"id":"11111111-1111-4111-8111-111111111105","email":"sec-admin-kos2@kosmate.test","name":"Eka Admin Kos 2"}
  ]'::JSONB;
  v_u JSONB;
  v_uid UUID;
  v_email TEXT;
  v_name TEXT;
  v_pw TEXT := 'KosMateTest!2026';
BEGIN
  FOR v_u IN SELECT jsonb_array_elements(v_users)
  LOOP
    v_uid := (v_u ->> 'id')::UUID;
    v_email := v_u ->> 'email';
    v_name := v_u ->> 'name';

    IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = v_uid) THEN
      INSERT INTO auth.users (
        instance_id, id, aud, role, email, encrypted_password,
        email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
        created_at, updated_at,
        confirmation_token, recovery_token, email_change_token_new, email_change
      )
      VALUES (
        '00000000-0000-0000-0000-000000000000',
        v_uid,
        'authenticated',
        'authenticated',
        v_email,
        extensions.crypt(v_pw, extensions.gen_salt('bf')),
        now(),
        '{"provider":"email","providers":["email"]}'::JSONB,
        jsonb_build_object('full_name', v_name),
        now(),
        now(),
        '', '', '', ''
      );

      INSERT INTO auth.identities (
        id, user_id, identity_data, provider, provider_id,
        last_sign_in_at, created_at, updated_at
      )
      VALUES (
        pg_catalog.gen_random_uuid(),
        v_uid,
        jsonb_build_object('sub', v_uid::TEXT, 'email', v_email, 'email_verified', TRUE),
        'email',
        v_uid::TEXT,
        now(),
        now(),
        now()
      );
    END IF;
  END LOOP;
END $$;
