BEGIN;

SELECT plan(2);

SELECT has_extension(
  'postgis',
  'postgis extension must be installed for geospatial features'
);

SELECT lives_ok(
  $$SELECT extensions.postgis_version()$$,
  'postgis_version() must execute without error'
);

SELECT * FROM finish();

ROLLBACK;
