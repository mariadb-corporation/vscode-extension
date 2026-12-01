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

import { LINE_BREAK, lineOf } from "../text.js";

/**
 * The sections of an MSM script, read as msm reads them: mariadb-shell-plugins
 * `msm_plugin/docs/script-format.md` ("Section banners"), implemented there
 * in `msm_plugin/lib/script_format.py`, whose names this module follows.
 * Free of `vscode`.
 */

/**
 * A section banner (msm's `SECTION_BANNER`). Every line at column 0:
 *
 * - `-- ` and one or more `#`, then only blanks;
 * - `-- MSM Section <three digits>:`, then a blank and the title, or the
 *   line's end (`-- MSM Section 140:Tables` is no banner);
 * - zero or more description lines, `--` then a blank or the line's end;
 * - `-- ` and `#` only, then only blanks - so `-- # note` is a
 *   description line, not the end.
 *
 * Lines break at `LINE_BREAK`: `\r\n`, `\n` or a lone `\r`, as msm reads
 * them, opening files in Python's text mode. So a title line ending in
 * `\r\r\n` is followed by an empty line, and is no banner. The script is
 * not normalized here, as the offsets are the script's own.
 * A banner starts where no character but a line break comes before it,
 * checked in the pattern: a match that does not start a line is not
 * taken, so a banner right after an indented one is still found.
 */
const SECTION_BANNER = ((): RegExp => {
    const end = `(?:${LINE_BREAK})`;

    return new RegExp(
        String.raw`(?<![^\r\n])-- #+[ \t]*${end}`
        + String.raw`-- MSM Section ([0-9]{3}):([ \t][^\r\n]*)?${end}`
        + String.raw`(?:--(?:[ \t][^\r\n]*)?${end})*?`
        + String.raw`-- #+[ \t]*(?:${LINE_BREAK}|$)`,
        "gu");
})();

/**
 * The kind section a deployment script starts with: such a script has the
 * deployment template's order, every other one's ids ascend.
 */
const DEPLOYMENT_KIND_ID = "003";

/** A section banner of a script, and where its section's body starts. */
export interface ISectionBanner {
    /** Its three digits, `180`. */
    id: string;
    /** Its title, trimmed; may be empty. */
    title: string;
    /** Where its first line starts. */
    start: number;
    /** Where the section's body starts: after its closing line. */
    bodyStart: number;
}

/** A section of a script msm reads. */
export interface IScriptSection extends ISectionBanner {
    /** Where its body ends: at the next banner, or the script's end. */
    bodyEnd: number;
}

/** What makes msm refuse a script's sections. */
export type SectionErrorKind = "duplicate-section" | "descending-section";

/** A script msm would refuse for its sections; the message is msm's. */
export class SectionError extends Error {
    public constructor(
        public readonly kind: SectionErrorKind,
        message: string,
    ) {
        super(message);
        this.name = "SectionError";
    }
}

/**
 * @param script An MSM script.
 *
 * @returns Its section banners, in the order of the script, unchecked.
 */
export const sectionBanners = (script: string): ISectionBanner[] => {
    return [...script.matchAll(SECTION_BANNER)].map((match) => {
        return {
            id: match[1],
            title: (match[2] ?? "").trim(),
            start: match.index,
            bodyStart: match.index + match[0].length,
        };
    });
};

/**
 * The sections of a script, refused as msm refuses them
 * (`script_format._check_ids`): an id twice, as writing it back would lose
 * one of the two bodies; and an id lower than the one before it, unless
 * the script is a deployment script - one whose first section is 003.
 *
 * @param script An MSM script.
 *
 * @returns Its sections, in the order of the script. Text before the
 *          first banner (msm's `license`) is in none. It throws a
 *          `SectionError` where msm would refuse the script.
 */
export const scriptSections = (script: string): IScriptSection[] => {
    const banners = sectionBanners(script);
    // The line msm names: a banner's `MSM Section` line, 1-based.
    const lineOfId = (banner: ISectionBanner): number => {
        return lineOf(script, banner.start) + 2;
    };
    const ordered = banners[0]?.id !== DEPLOYMENT_KIND_ID;
    const seen = new Map<string, ISectionBanner>();
    banners.forEach((banner, index) => {
        const first = seen.get(banner.id);
        if (first !== undefined) {
            throw new SectionError("duplicate-section",
                `MSM Section ${banner.id} appears twice, at lines `
                + `${lineOfId(first)} and ${lineOfId(banner)}.`);
        }
        // Three digits each, so they compare as strings; and as each one
        // before ascended, the one before is the highest.
        const before = banners[index - 1];
        if (ordered && before !== undefined && banner.id < before.id) {
            throw new SectionError("descending-section",
                `MSM Section ${before.id} comes before ${banner.id} (line `
                + `${lineOfId(banner)}); the sections of this script have `
                + "to be in ascending order.");
        }
        seen.set(banner.id, banner);
    });

    return banners.map((banner, index) => {
        return { ...banner, bodyEnd: banners[index + 1]?.start
            ?? script.length };
    });
};
