-- The weekly timesheet report goes out on Tuesday at 09:00 Pakistan time, not
-- Monday: timesheets are approved during Monday, so Monday's email went out
-- before the approvals. Still once per ISO week (timesheet_weekly_report_tick).

select cron.unschedule('babultech-weekly-timesheet-report') where exists (select 1 from cron.job where jobname = 'babultech-weekly-timesheet-report');
select cron.schedule('babultech-weekly-timesheet-report', '0 4 * * 2', 'select public.timesheet_weekly_report_tick()');
