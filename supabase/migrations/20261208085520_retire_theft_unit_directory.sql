-- Once the scoped form is deployed, retire anonymous access to the old venue directories.
revoke execute on function public.theft_intake_units(),theft.units(),
  public.theft_reporting_units(),theft.units_with_rates(),
  public.theft_reporting_options(),theft.reporting_options(),
  public.theft_reporting_offers(),theft.reporting_offers() from public,anon;
notify pgrst,'reload schema';
