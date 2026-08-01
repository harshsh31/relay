import { IsString, IsNotEmpty, IsObject } from "class-validator";

export class PublishEventDto {
  @IsString()
  @IsNotEmpty()
  eventType!: string;

  // Same key twice → one event, one fan-out.
  @IsString()
  @IsNotEmpty()
  idempotencyKey!: string;

  @IsObject()
  payload!: Record<string, unknown>;
}
