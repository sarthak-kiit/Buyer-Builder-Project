-- A verified builder who changes the company details waits for the admin again.
-- The new details stay here until then, so buyers never see a name that nobody checked.
alter table builders add column new_company_name text;
alter table builders add column new_rera_promoter_no text;
alter table builders add check ((new_company_name is null) = (new_rera_promoter_no is null));
alter table builders add check (new_company_name is null or status = 'pending');
