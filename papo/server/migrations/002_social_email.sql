-- Amizades, bloqueios, e-mail da conta e tokens de verificação/recuperação de senha.

ALTER TABLE users ADD COLUMN email TEXT CHECK (email IS NULL OR email = lower(email));
ALTER TABLE users ADD COLUMN email_verified_at BIGINT;
-- Um e-mail verificado pertence a uma única conta (e-mails não verificados não "reservam" nada).
CREATE UNIQUE INDEX users_email_verified ON users(email) WHERE email_verified_at IS NOT NULL;

-- Só o hash SHA-256 do token vai para o banco; o token original só existe no e-mail enviado.
CREATE TABLE email_tokens (
  token_hash TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify','reset')),
  email TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  expires_at BIGINT NOT NULL,
  used_at BIGINT
);
CREATE INDEX email_tokens_user ON email_tokens(user_id, purpose);
CREATE INDEX email_tokens_expires ON email_tokens(expires_at);

-- Uma linha por par de usuários (user_a < user_b). status 'pending' = solicitação enviada por requested_by.
CREATE TABLE friendships (
  user_a BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_b BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted')),
  requested_by BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  accepted_at BIGINT,
  PRIMARY KEY (user_a, user_b),
  CHECK (user_a < user_b)
);
CREATE INDEX friendships_b ON friendships(user_b);

CREATE TABLE blocks (
  blocker_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL,
  PRIMARY KEY (blocker_id, blocked_id),
  CHECK (blocker_id <> blocked_id)
);
CREATE INDEX blocks_blocked ON blocks(blocked_id);
