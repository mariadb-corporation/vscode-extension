# Where these fixtures come from

A copy of `msm_plugin/tests/fixtures/sections/` in
[mariadb-shell-plugins](https://github.com/mariadb-corporation/mariadb-shell-plugins),
the cases of msm's section banner grammar (`msm_plugin/docs/script-format.md`,
"Section banners"). `README.md` and the cases are copied as they are; this
note is the extension's own.

A change goes into msm first and is copied from there, so the readers stay in
step: `src/test/msm/scriptFormat.test.ts` runs every case against
`src/msm/scriptFormat.ts`. The extension reads lines, as msm does, so it checks
`sections` and `error` and leaves `tokenizer` (lsp-server's) alone.

Copied from mariadb-shell-plugins commit `a2c6eefe` on main,
mariadb-corporation/mariadb-shell-plugins#159, which made a lone `\r` a line
break (`lone_cr_in_title` became `lone_cr_ends_a_line`); #156 introduced
them.

`.gitattributes` keeps the `.sql` files byte-exact, so the CRLF case stays
CRLF.
