alter table auth_companies add column directory_sample boolean not null default false;
alter table auth_companies add constraint directory_samples_are_demo check (not directory_sample or is_demo);
