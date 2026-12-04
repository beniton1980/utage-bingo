CREATE TABLE "bingo_staff_login_limits" (
	"bucket" text PRIMARY KEY NOT NULL,
	"window_started" bigint NOT NULL,
	"attempts" integer NOT NULL
);
