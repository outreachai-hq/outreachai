-- Remove leftover project-specific default from EmailAccount.sesConfigurationSet
ALTER TABLE "EmailAccount" ALTER COLUMN "sesConfigurationSet" DROP DEFAULT;
