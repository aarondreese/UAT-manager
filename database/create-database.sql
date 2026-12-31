-- Run once per install, connected to the default "postgres" database as a superuser.
-- Change the password first, and put the same one in .env.
CREATE ROLE uat_app LOGIN PASSWORD 'change-me';
CREATE DATABASE uat_manager OWNER uat_app ENCODING 'UTF8' TEMPLATE template0;
