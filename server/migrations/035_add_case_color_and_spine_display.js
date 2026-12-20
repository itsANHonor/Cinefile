exports.up = async function (knex) {
  const hasCaseColor = await knex.schema.hasColumn('physical_items', 'case_color');
  if (!hasCaseColor) {
    await knex.schema.alterTable('physical_items', (table) => {
      table.string('case_color').nullable(); // e.g. '#151517', overrides format-derived default
    });
  }

  const hasSpineDisplay = await knex.schema.hasColumn('physical_items', 'spine_display');
  if (!hasSpineDisplay) {
    await knex.schema.alterTable('physical_items', (table) => {
      table.string('spine_display').nullable(); // null = auto (photo if available), 'color', 'photo'
    });
  }
};

exports.down = async function (knex) {
  const hasSpineDisplay = await knex.schema.hasColumn('physical_items', 'spine_display');
  if (hasSpineDisplay) {
    await knex.schema.alterTable('physical_items', (table) => {
      table.dropColumn('spine_display');
    });
  }

  const hasCaseColor = await knex.schema.hasColumn('physical_items', 'case_color');
  if (hasCaseColor) {
    await knex.schema.alterTable('physical_items', (table) => {
      table.dropColumn('case_color');
    });
  }
};
