-- Lets a knowledge point belong to the whole platform (brandId empty) so
-- research an Oyinca admin approves can help every brand's captions.
-- Additive: it only relaxes one column; every existing row keeps its brand.
ALTER TABLE "KnowledgeEntry" ALTER COLUMN "brandId" DROP NOT NULL;
