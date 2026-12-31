-- The first design system (creative plans) was replaced by the design worker in October 2026. Its timer kept
-- calling a function every two minutes that had nothing left to do; the function is removed with this change.
-- Its rows and tables stay.
do $$
begin
  if exists (select 1 from cron.job where jobname = 'advance-creative-plans') then
    perform cron.unschedule('advance-creative-plans');
  end if;
end $$;
