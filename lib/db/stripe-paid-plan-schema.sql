-- Zoltra – planen som faktiskt är betald för perioden (från invoice.paid). Körs efter stripe-schema.sql.
-- En uppgradering ger högre krediter först när mellanskillnaden är betald. Lägger bara till en kolumn.
ALTER TABLE subscriptions ADD COLUMN IF NOT EXISTS paid_plan_id TEXT;
