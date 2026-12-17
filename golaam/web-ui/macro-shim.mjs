/**
 * Define MACRO before any CLI module is evaluated.
 *
 * The bundler injects MACRO as a global; running from source it is absent, and
 * the first module touching it dies with "MACRO is not defined". Measured: a
 * research run searched, ranked and read eight sources, then synthesis failed
 * with exactly that and fell back to "returning compiled sources" — a list of
 * links with no prose.
 *
 * This lives in its own module because ESM HOISTS imports: assigning the
 * global at the top of a script still runs after every import has been
 * evaluated. Import ORDER is honoured though, so importing this first is what
 * makes the assignment happen in time. usage-status.mjs gets away with an
 * inline assignment only because it imports nothing that reads MACRO at
 * module scope.
 */
globalThis.MACRO ??= {
  VERSION: '2.0.0-golaam',
  FEEDBACK_CHANNEL: 'the Golaam repository',
  README_URL: '',
  PACKAGE_URL: '',
  ISSUES_EXPLAINER: 'report this at the Golaam repository',
}
