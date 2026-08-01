import {
  IsArray,
  ArrayNotEmpty,
  IsString,
  IsUrl,
  IsOptional,
} from "class-validator";

const URL_OPTS = { require_tld: false, protocols: ["http", "https"] };

export class CreateEndpointDto {
  @IsUrl(URL_OPTS)
  url!: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  eventTypes!: string[];

  @IsOptional()
  @IsString()
  description?: string;
}

export class UpdateEndpointDto {
  @IsOptional()
  @IsUrl(URL_OPTS)
  url?: string;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsString({ each: true })
  eventTypes?: string[];

  @IsOptional()
  @IsString()
  description?: string;
}
