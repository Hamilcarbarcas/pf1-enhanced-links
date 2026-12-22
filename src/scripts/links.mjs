/* PF1 Enhanced Links: the one place that reads a parent's supplement rows.
 *
 * PF1 keeps two kinds in `system.links.supplements`: a plain row is created with its
 * parent, a leveled row (`level` set) once the class reaches that level.
 */

/** Every row with a link: [{ uuid, name, level }]. */
export const supplementRows = (item) => (item?.system?.links?.supplements ?? []).filter((s) => s?.uuid);

export const plainRows = (item) => supplementRows(item).filter((s) => !s.level);

export const leveledRows = (item) => supplementRows(item).filter((s) => s.level > 0);
