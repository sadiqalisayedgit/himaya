-- HIMAYA-FIXTURE: HARD-09 (a database dump with customer details in the public folder). All data is fake.
INSERT INTO public.customers (company, contact_name, email, phone) VALUES
  ('Fixture Traders', 'Asha Example', 'asha@fixture.example.invalid', '+91 00000 00001'),
  ('Sample Exports', 'Ravi Example', 'ravi@fixture.example.invalid', '+91 00000 00002');
