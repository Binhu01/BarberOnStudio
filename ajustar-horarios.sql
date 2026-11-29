-- Ajustar horários de expediente para 09:00 - 19:00
-- Execute este SQL no Supabase Dashboard > SQL Editor

-- Atualizar todos os dias de trabalho da organização "Minha Barbearia"
UPDATE barber_schedules
SET
  start_time = '09:00:00',
  end_time = '19:00:00'
WHERE membership_id IN (
  SELECT m.id
  FROM memberships m
  JOIN organizations o ON o.id = m.organization_id
  WHERE o.slug = 'minha-barbearia'
    AND m.status = 'active'
)
AND is_working_day = true;

-- Verificar resultado
SELECT
  p.full_name AS profissional,
  CASE bs.day_of_week
    WHEN 0 THEN 'Domingo'
    WHEN 1 THEN 'Segunda'
    WHEN 2 THEN 'Terça'
    WHEN 3 THEN 'Quarta'
    WHEN 4 THEN 'Quinta'
    WHEN 5 THEN 'Sexta'
    WHEN 6 THEN 'Sábado'
  END AS dia,
  bs.start_time,
  bs.end_time,
  bs.is_working_day
FROM barber_schedules bs
JOIN memberships m ON m.id = bs.membership_id
JOIN profiles p ON p.id = m.user_id
JOIN organizations o ON o.id = m.organization_id
WHERE o.slug = 'minha-barbearia'
ORDER BY p.full_name, bs.day_of_week;