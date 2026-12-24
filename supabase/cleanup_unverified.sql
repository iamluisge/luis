create extension if not exists pg_cron with schema pg_catalog;

select cron.unschedule(jobid)
from cron.job
where jobname = 'winkel-delete-expired-unverified-customers';

select cron.schedule(
  'winkel-delete-expired-unverified-customers',
  '* * * * *',
  $job$
    delete from auth.users
    where email_confirmed_at is null
      and invited_at is null
      and created_at < now() - interval '5 minutes';
  $job$
);
