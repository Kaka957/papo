-- Etapa 7 (configurações), complemento da 009.
-- Toda sessão nova ganha o identificador público sozinha, mesmo quando não nasce do login: é o caso das sessões
-- copiadas pela migração de bancos SQLite antigos (scripts/migrate-sqlite.js), que não conhecem essa coluna.
-- O login continua gerando o próprio identificador (aleatório, de 24 caracteres); este valor é só a reserva.
-- O identificador não é segredo: sozinho não dá acesso a nada (só a dona da conta, já conectada, usa para encerrar).
ALTER TABLE sessions ALTER COLUMN public_id SET DEFAULT md5(random()::text || ':' || clock_timestamp()::text);
