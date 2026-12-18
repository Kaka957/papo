-- Molduras de perfil (catálogo em server/frames.js). NULL = sem moldura.
-- A permissão (gratuita ou exclusiva do Papo Plus) é conferida no servidor ao salvar e ao mostrar o perfil.
ALTER TABLE users ADD COLUMN avatar_frame TEXT;
