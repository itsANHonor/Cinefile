import { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  const hasCaseType = await knex.schema.hasColumn('physical_items', 'case_type');
  if (!hasCaseType) {
    await knex.schema.alterTable('physical_items', (table) => {
      table.string('case_type').nullable(); // null = unconfirmed (use recommended inference)
    });
  }

  const hasSlipcover = await knex.schema.hasColumn('physical_items', 'has_slipcover');
  if (!hasSlipcover) {
    await knex.schema.alterTable('physical_items', (table) => {
      table.boolean('has_slipcover').nullable(); // null = unconfirmed (use recommended inference)
    });
  }

  const hasShelfHeight = await knex.schema.hasColumn('shelves', 'height_mm');
  if (!hasShelfHeight) {
    await knex.schema.alterTable('shelves', (table) => {
      table.float('height_mm').nullable();
    });
  }

  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_shelf_placements_shelf_pos ON shelf_placements (shelf_id, position)'
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_physical_item_media_item_disc ON physical_item_media (physical_item_id, disc_number)'
  );
  await knex.raw(
    'CREATE INDEX IF NOT EXISTS idx_physical_items_case_type ON physical_items (case_type)'
  );
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP INDEX IF EXISTS idx_physical_items_case_type');
  await knex.raw('DROP INDEX IF EXISTS idx_physical_item_media_item_disc');
  await knex.raw('DROP INDEX IF EXISTS idx_shelf_placements_shelf_pos');

  const hasShelfHeight = await knex.schema.hasColumn('shelves', 'height_mm');
  if (hasShelfHeight) {
    await knex.schema.alterTable('shelves', (table) => {
      table.dropColumn('height_mm');
    });
  }

  const hasSlipcover = await knex.schema.hasColumn('physical_items', 'has_slipcover');
  if (hasSlipcover) {
    await knex.schema.alterTable('physical_items', (table) => {
      table.dropColumn('has_slipcover');
    });
  }

  const hasCaseType = await knex.schema.hasColumn('physical_items', 'case_type');
  if (hasCaseType) {
    await knex.schema.alterTable('physical_items', (table) => {
      table.dropColumn('case_type');
    });
  }
}
