alter table platform_contact_settings
    add column platform_name varchar(120) not null default '简易装',
    add column notify_reviews boolean not null default true,
    add column notify_inquiries boolean not null default true,
    add column notify_subscriptions boolean not null default true;
