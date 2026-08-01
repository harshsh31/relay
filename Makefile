.PHONY: run stop logs build install migrate seed test test-unit test-e2e clean

# Bring the whole system up (postgres, migrate+seed, api, worker, mock-receiver)
run:
	docker compose up --build

# Same but detached
run-d:
	docker compose up --build -d

stop:
	docker compose down

# Wipe volumes (fresh database)
clean:
	docker compose down -v

logs:
	docker compose logs -f api worker

# Local (non-docker) helpers
install:
	npm install

build:
	npm run build

migrate:
	npm run db:migrate

seed:
	npm run db:seed

test-unit:
	npm run test:unit

test-e2e:
	npm run test:e2e

test: test-unit test-e2e
