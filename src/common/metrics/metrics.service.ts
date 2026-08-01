import { Injectable } from "@nestjs/common";
import {
  Registry,
  Counter,
  Histogram,
  Gauge,
  collectDefaultMetrics,
} from "prom-client";

// Prometheus metrics, exposed at GET /metrics.
@Injectable()
export class MetricsService {
  readonly registry = new Registry();

  readonly deliveriesAttempted = new Counter({
    name: "relay_deliveries_attempted_total",
    help: "Delivery attempts made",
    labelNames: ["outcome"] as const,
    registers: [this.registry],
  });

  readonly deliveriesSucceeded = new Counter({
    name: "relay_deliveries_succeeded_total",
    help: "Deliveries that received a 2xx",
    registers: [this.registry],
  });

  readonly deliveriesDeadLettered = new Counter({
    name: "relay_deliveries_dead_lettered_total",
    help: "Deliveries moved to dead-letter",
    registers: [this.registry],
  });

  readonly attemptLatency = new Histogram({
    name: "relay_attempt_duration_seconds",
    help: "HTTP attempt latency by outcome",
    labelNames: ["outcome"] as const,
    buckets: [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 30],
    registers: [this.registry],
  });

  readonly backlogDepth = new Gauge({
    name: "relay_backlog_depth",
    help: "Pending deliveries eligible for attempt",
    registers: [this.registry],
  });

  constructor() {
    collectDefaultMetrics({ register: this.registry });
  }

  metrics(): Promise<string> {
    return this.registry.metrics();
  }
}
