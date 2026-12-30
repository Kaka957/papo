-- Etapa 7 (configurações).
-- 1) Sessões identificáveis: cada sessão ganha um identificador público aleatório (não é o token nem o hash dele;
--    sozinho não dá acesso a nada) e um resumo do aparelho ("Chrome", "Windows"), para a pessoa reconhecer e
--    encerrar uma sessão de cada vez. O texto completo do navegador (User-Agent) e o IP não são guardados aqui.
ALTER TABLE sessions ADD COLUMN public_id TEXT;
ALTER TABLE sessions ADD COLUMN client TEXT NOT NULL DEFAULT '' CHECK (length(client) <= 40);
ALTER TABLE sessions ADD COLUMN platform TEXT NOT NULL DEFAULT '' CHECK (length(platform) <= 40);
-- sessões que já existiam: identificador aleatório (o aparelho aparece como "desconhecido" até a pessoa entrar de novo)
UPDATE sessions SET public_id = md5(token_hash || ':' || random()::text || ':' || clock_timestamp()::text) WHERE public_id IS NULL;
ALTER TABLE sessions ALTER COLUMN public_id SET NOT NULL;
CREATE UNIQUE INDEX sessions_public_id ON sessions(public_id);

-- 2) Notificações por servidor: 'all' = toda mensagem | 'mentions' = só menções | 'none' = nada.
--    Sem linha = segue o modo escolhido em cada aparelho.
CREATE TABLE notify_prefs (
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  server_id BIGINT NOT NULL REFERENCES servers(id) ON DELETE CASCADE,
  level TEXT NOT NULL CHECK (level IN ('all','mentions','none')),
  PRIMARY KEY (user_id, server_id)
);
