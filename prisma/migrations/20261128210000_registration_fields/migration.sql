-- CreateEnum
CREATE TYPE "Sex" AS ENUM ('MALE', 'FEMALE');

-- CreateEnum
CREATE TYPE "AgeBand" AS ENUM ('AGE_0_4', 'AGE_5_17', 'AGE_18_39', 'AGE_40_59', 'AGE_60_PLUS');

-- AlterTable
ALTER TABLE "Household" ADD COLUMN     "notes" TEXT;

-- AlterTable
ALTER TABLE "Member" ADD COLUMN     "ageBand" "AgeBand",
ADD COLUMN     "sex" "Sex";
