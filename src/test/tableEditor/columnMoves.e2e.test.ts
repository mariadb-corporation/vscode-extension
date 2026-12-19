/*
 * Copyright (c) 2026, MariaDB plc.
 *
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License, version 2.0,
 * as published by the Free Software Foundation.
 *
 * This program is distributed in the hope that it will be useful, but
 * WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See
 * the GNU General Public License, version 2.0, for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program; if not, write to the Free Software Foundation, Inc.,
 * 51 Franklin St, Fifth Floor, Boston, MA 02110-1301 USA
 */

import { describe, expect, it } from "vitest";

import { LspEdit, tableOfOutline } from "../../tableEditor/lspEdit.js";
import {
    draftOf,
    movedColumns,
    newRowKey,
    renameColumn,
    tableEdits,
} from "../../tableEditor/tableDraft.js";

/**
 * The table editor's column moves against a real mariadb-lsp: the edits
 * `tableEdits` makes for a reordered draft give the draft's order in the
 * binary's outline, and a MODIFY ... AFTER / FIRST per moved column.
 * Opt-in, with a binary whose `edit --ops` says `column_moves`:
 *
 *     MARIADB_LSP=/path/to/mariadb-lsp npx vitest run columnMoves.e2e
 */

const lspBinary = process.env.MARIADB_LSP;

/** The table a foreign key of `t` references. */
const PARENT = "CREATE TABLE `p` (\n"
    + "  `code` VARCHAR(20) NOT NULL,\n"
    + "  PRIMARY KEY (`code`)\n"
    + ") ENGINE=InnoDB;\n\n";

const SCRIPT = PARENT + "CREATE TABLE `t` (\n"
    + "  `a` INT NOT NULL,\n"
    + "  `b` VARCHAR(20) DEFAULT NULL COMMENT 'bee',\n"
    + "  `c` DATETIME DEFAULT NULL,\n"
    + "  `d` DECIMAL(10,2) NOT NULL DEFAULT 0.00,\n"
    + "  `e` TEXT,\n"
    + "  PRIMARY KEY (`a`),\n"
    + "  KEY `ix_c` (`c`),\n"
    + "  CONSTRAINT `fk_b` FOREIGN KEY (`b`) REFERENCES `p` (`code`)\n"
    + ") ENGINE=InnoDB;\n";

/** The same table, some of its columns added by later statements. */
const ALTERED = PARENT + "CREATE TABLE `t` (\n"
    + "  `a` INT NOT NULL,\n"
    + "  `b` VARCHAR(20) DEFAULT NULL COMMENT 'bee',\n"
    + "  PRIMARY KEY (`a`),\n"
    + "  CONSTRAINT `fk_b` FOREIGN KEY (`b`) REFERENCES `p` (`code`)\n"
    + ") ENGINE=InnoDB;\n\n"
    + "ALTER TABLE `t` ADD COLUMN `c` DATETIME DEFAULT NULL,\n"
    + "  ADD KEY `ix_c` (`c`);\n\n"
    + "ALTER TABLE `t` ADD COLUMN (`d` DECIMAL(10,2) NOT NULL DEFAULT 0.00,\n"
    + "  `e` TEXT);\n";

describe.runIf(lspBinary !== undefined)("column moves against a real "
    + "mariadb-lsp", () => {
    const lsp = new LspEdit(() => { return Promise.resolve(lspBinary); });

    it("says it moves columns", async () => {
        expect(await lsp.movesColumns()).toBe(true);
    });

    it.each([["one CREATE TABLE", SCRIPT],
        ["columns added by later ALTER TABLEs", ALTERED]])("gives the "
        + "draft's order for reorderings with adds, renames and drops, the "
        + "foreign key kept: %s", async (_name, script) => {
        const read = tableOfOutline((await lsp.edit({ text: script }, null))
            .outline, null, "t");
        expect(read).toBeDefined();
        const table = read!.table;
        let seed = 11;
        const random = (below: number): number => {
            seed = (seed * 1103515245 + 12345) % 2147483648;

            return seed % below;
        };
        for (let round = 0; round < 40; round++) {
            let draft = draftOf(table, []);
            for (let k = draft.columns.length - 1; k > 0; k--) {
                const j = random(k + 1);
                [draft.columns[k], draft.columns[j]]
                    = [draft.columns[j], draft.columns[k]];
            }
            if (random(2) === 0) {
                draft.columns.splice(random(draft.columns.length + 1), 0,
                    { key: newRowKey("c"), name: "added", type: "INT",
                        primary: false });
            }
            if (random(3) === 0) {
                // As the page renames: its indexes follow.
                const renamed = draft.columns[random(draft.columns.length)];
                draft = renameColumn(draft, renamed.key, `${renamed.name}_x`);
            }
            const dropped = draft.columns.find((column) => {
                return column.origin === 4;
            });
            if (dropped !== undefined && random(3) === 0) {
                dropped.dropped = true;
            }
            const edits = tableEdits(table, [], draft);
            const result = await lsp.edit({ text: script }, null, edits, true);
            const after = tableOfOutline(result.outline, null, "t");
            const wanted = draft.columns.filter((column) => {
                return column.dropped !== true;
            }).map((column) => { return column.name; });
            expect(after?.table.columns.map((column) => {
                return column.name;
            }), JSON.stringify(edits)).toEqual(wanted);
            // Every place in the migration: the moves', and the adds'.
            const places = result.migration.map((statement) => {
                return statement.sql;
            }).join("\n").match(/ (AFTER `[^`]+`|FIRST)(?=,|$)/gm) ?? [];
            const adds = edits.filter((edit) => {
                return edit.op === "add_column";
            }).length;
            expect(places.length - adds).toBe(movedColumns(draft).size);
            // The foreign key on `b` goes along, renamed or moved.
            expect(after?.table.foreign_keys?.map((key) => {
                return key.columns;
            })).toEqual([[draft.columns.find((column) => {
                return column.origin === 1;
            })!.name]]);
        }
    });
});
