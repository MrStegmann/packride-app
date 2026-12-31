-- Unify avoid_highways and avoid_expressways into avoid_highways (autopistas y autovías).
alter table public.group_routes
  alter column options set default '{"avoid_tolls":false,"avoid_highways":false}'::jsonb;

update public.group_routes
set options = jsonb_build_object(
      'avoid_tolls',
      coalesce((options ->> 'avoid_tolls')::boolean, false),
      'avoid_highways',
      coalesce((options ->> 'avoid_highways')::boolean, false)
        or coalesce((options ->> 'avoid_expressways')::boolean, false)
    ),
    unapplied_exclusions = array_remove(
      array_replace(unapplied_exclusions, 'avoid_expressways', 'avoid_highways'),
      null
    )
where options ? 'avoid_expressways'
   or 'avoid_expressways' = any(unapplied_exclusions);
