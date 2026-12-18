import {
  pgTable,
  uuid,
  text,
  boolean,
  integer,
  bigint,
  date,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const accounts = pgTable("accounts", {
  id: uuid("id").primaryKey().defaultRandom(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  kind: text("kind").notNull(),
  maskedLabel: text("masked_label").notNull(),
});

export const categories = pgTable("categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  isCustom: boolean("is_custom").notNull().default(false),
  // Roll-up dimension: how this category counts (see src/lib/flow-types.ts).
  flowType: text("flow_type", {
    enum: ["earned_income", "living_expense", "mortgage", "non_operating", "internal"],
  })
    .notNull()
    .default("living_expense"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const importBatches = pgTable("import_batches", {
  id: uuid("id").primaryKey().defaultRandom(),
  accountId: uuid("account_id")
    .notNull()
    .references(() => accounts.id),
  filename: text("filename").notNull(),
  fileSha256: text("file_sha256").notNull(),
  format: text("format").notNull(),
  rowsParsed: integer("rows_parsed").notNull().default(0),
  rowsInserted: integer("rows_inserted").notNull().default(0),
  rowsSkippedDuplicate: integer("rows_skipped_duplicate").notNull().default(0),
  status: text("status").notNull().default("committed"),
  warnings: jsonb("warnings"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const transactions = pgTable(
  "transactions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sourceHash: text("source_hash").notNull().unique(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id),
    date: date("date", { mode: "string" }).notNull(),
    description: text("description").notNull(),
    merchant: text("merchant").notNull(),
    amountCents: bigint("amount_cents", { mode: "number" }).notNull(),
    isDebit: boolean("is_debit").notNull(),
    balanceCents: bigint("balance_cents", { mode: "number" }),
    originalCategoryId: uuid("original_category_id")
      .notNull()
      .references(() => categories.id),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id),
    hasSingleOverride: boolean("has_single_override").notNull().default(false),
    isInternal: boolean("is_internal").notNull().default(false),
    importBatchId: uuid("import_batch_id").references(() => importBatches.id),
    raw: jsonb("raw"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("transactions_date_idx").on(t.date),
    index("transactions_category_idx").on(t.categoryId),
    index("transactions_account_date_idx").on(t.accountId, t.date),
    index("transactions_merchant_idx").on(t.merchant),
  ],
);

export const merchantRules = pgTable(
  "merchant_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    accountId: uuid("account_id")
      .notNull()
      .references(() => accounts.id),
    merchantKey: text("merchant_key").notNull(),
    // Pattern rules key on merchantPatternKey (reference numbers etc.
    // stripped) and match every variant; exact rules win over them.
    isPattern: boolean("is_pattern").notNull().default(false),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id),
    source: text("source").notNull().default("manual"),
  },
  (t) => [uniqueIndex("merchant_rules_account_key_pattern_uidx").on(t.accountId, t.merchantKey, t.isPattern)],
);

export const categoryEdits = pgTable(
  "category_edits",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    transactionId: uuid("transaction_id")
      .notNull()
      .references(() => transactions.id),
    scope: text("scope").notNull(),
    groupId: uuid("group_id").notNull(),
    prevCategoryId: uuid("prev_category_id")
      .notNull()
      .references(() => categories.id),
    newCategoryId: uuid("new_category_id")
      .notNull()
      .references(() => categories.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("category_edits_created_idx").on(t.createdAt), index("category_edits_group_idx").on(t.groupId)],
);

export const adminCredentials = pgTable("admin_credentials", {
  id: uuid("id").primaryKey().defaultRandom(),
  passwordHash: text("password_hash").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export type Account = typeof accounts.$inferSelect;
export type Category = typeof categories.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
export type MerchantRule = typeof merchantRules.$inferSelect;
