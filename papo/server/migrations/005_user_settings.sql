-- Preferências da conta que valem em todos os aparelhos: aparência (tema, densidade, escala, fonte, animações)
-- e privacidade da atividade (Rich Presence). Texto JSON sempre validado pelo servidor (server/settings.js) antes
-- de gravar; o limite de tamanho impede que a coluna vire depósito de dados.
ALTER TABLE users ADD COLUMN settings TEXT NOT NULL DEFAULT '{}' CHECK (length(settings) <= 8000);
