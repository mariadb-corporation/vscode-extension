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

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { lineOf } from "../../mrs/restScript.js";
import { restSectionOf } from "../../msm/developmentScript.js";
import {
    scriptSections,
    sectionBanners,
    SectionError,
    type SectionErrorKind,
} from "../../msm/scriptFormat.js";

/** A banner as msm writes it, with a description. */
const banner = (id: string, title: string): string => {
    return `-- ${"#".repeat(77)}\n-- MSM Section ${id}: ${title}\n`
        + `-- ${"-".repeat(77)}\n-- What it is for\n`
        + `-- ${"#".repeat(77)}\n`;
};

/** The body of Section 180 in `developmentScript`. */
const BODY = "\n-- Create a REST service\n\nCREATE REST SERVICE /s;\n\n";

/** A development script with the sections around 180, as msm writes it. */
const developmentScript = (body: string): string => {
    return `${banner("170", "Authorization")}\n-- Create ROLEs\n\n\n`
        + `${banner("180", "REST Service Definition")}${body}`
        + `${banner("190", "Removal of Helpers")}\n-- Drop helpers\n`;
};

describe("a development script's sections", () => {
    it("finds each section's body between its banner and the next", () => {
        const text = developmentScript(BODY);
        const [first, rest, last] = scriptSections(text);

        expect(text.slice(rest.bodyStart, rest.bodyEnd)).toBe(BODY);
        expect(text.slice(first.bodyStart, first.bodyEnd))
            .toBe("\n-- Create ROLEs\n\n\n");
        expect(text.slice(last.bodyStart, last.bodyEnd))
            .toBe("\n-- Drop helpers\n");
        expect(rest).toMatchObject({ id: "180",
            title: "REST Service Definition" });
    });

    it("reads the REST SQL and the line it starts on", () => {
        const section = restSectionOf(developmentScript(BODY))!;

        expect(section.sql).toBe(BODY);
        // A five-line banner, the four lines of Section 170's body, and
        // Section 180's banner.
        expect(section.line).toBe(14);
        expect(restSectionOf("CREATE TABLE t (id INT);")).toBeUndefined();
    });

    it("reads a script with Windows line ends", () => {
        const section = restSectionOf(
            developmentScript(BODY).replaceAll("\n", "\r\n"))!;

        expect(section.sql).toBe(BODY.replaceAll("\n", "\r\n"));
        expect(section.line).toBe(14);
    });

    it("takes a lone \\r for a line break, as msm and VS Code do", () => {
        const section = restSectionOf(
            developmentScript(BODY).replaceAll("\n", "\r"))!;

        expect(section.sql).toBe(BODY.replaceAll("\n", "\r"));
        expect(section.line).toBe(14);
        expect(lineOf("a\r\nb\rc\nd", 7)).toBe(3);
        // On the `\n` of a `\r\n`: still the line it ends.
        expect(lineOf("a\r\nb", 2)).toBe(0);
        expect(lineOf("a\r\nb", 3, { offset: 2, line: 0 })).toBe(1);
    });
});

describe("a script msm would refuse", () => {
    const short = (id: string) => {
        return `-- ####\n-- MSM Section ${id}: Part\n-- ####\nSELECT ${id};\n`;
    };

    it("refuses Section 180 twice rather than read the first", () => {
        const text = short("170") + short("180") + short("180");

        expect(() => { return restSectionOf(text); }).toThrow(
            new SectionError("duplicate-section",
                "MSM Section 180 appears twice, at lines 6 and 10."));
    });

    it("refuses a script whose ids descend, naming both", () => {
        expect(() => {
            return restSectionOf(short("190") + short("180"));
        }).toThrow("MSM Section 190 comes before 180 (line 6); the sections "
            + "of this script have to be in ascending order.");
    });
});

/** msm's section banner fixtures, copied: see their ORIGIN.md. */
const FIXTURES = join(import.meta.dirname, "..", "fixtures", "sections");

/** What a fixture's `.json` says a reader finds in its `.sql`. */
interface IFixture {
    sections: Array<{
        id: string;
        title: string;
        banner_line: number;
        body_start_line: number;
        body_end_line: number;
    }>;
    error?: SectionErrorKind;
}

/**
 * @param script A fixture's script.
 *
 * @returns Its banners in the fixtures' shape, lines 1-based as msm's own
 *          test counts them.
 */
const foundSections = (script: string): IFixture["sections"] => {
    const banners = sectionBanners(script);
    const lineCount = script.split(/\r\n?|\n/u).length
        - (/[\r\n]$/u.test(script) ? 1 : 0);

    return banners.map((found, index) => {
        const next = banners[index + 1];

        return {
            id: found.id,
            title: found.title,
            banner_line: lineOf(script, found.start) + 1,
            // The line after the closing one, also where that is the
            // script's last and has no line break.
            body_start_line: lineOf(script, found.bodyStart - 1) + 2,
            body_end_line: next === undefined
                ? lineCount : lineOf(script, next.start),
        };
    });
};

describe("msm's section banner fixtures", () => {
    const cases = readdirSync(FIXTURES).filter((name) => {
        return name.endsWith(".sql");
    }).map((name) => { return name.slice(0, -".sql".length); });

    it("has an expectation for every case, and a CRLF one kept CRLF",
        () => {
            expect(cases.length).toBeGreaterThan(0);
            expect(readdirSync(FIXTURES).filter((name) => {
                return name.endsWith(".json");
            }).map((name) => { return name.slice(0, -".json".length); }))
                .toEqual(cases);
            expect(readFileSync(join(FIXTURES, "template_next_crlf.sql"),
                "utf8")).toContain("\r\n");
        });

    it.each(cases)("reads %s as msm does", (name) => {
        const script = readFileSync(join(FIXTURES, `${name}.sql`), "utf8");
        const expected = JSON.parse(readFileSync(
            join(FIXTURES, `${name}.json`), "utf8")) as IFixture;

        expect(foundSections(script)).toEqual(expected.sections);
        // As msm opens files: Python's text mode turns `\r\n` and a lone
        // `\r` into `\n`.
        expect(foundSections(script.replaceAll(/\r\n?/gu, "\n")))
            .toEqual(expected.sections);
        if (expected.error === undefined) {
            expect(() => { scriptSections(script); }).not.toThrow();
        } else {
            expect(() => { scriptSections(script); })
                .toThrow(expect.objectContaining({ kind: expected.error }));
        }
    });
});
