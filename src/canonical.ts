// Canonical JSON serialization that matches Go's encoding/json byte-for-byte.
//
// The Service Constructor platform verifies signatures over `json.Marshal(...)`
// of a Go struct with the `sig` field blanked. To produce a signature the
// platform will accept, this service must serialize the SAME bytes. Go's rules
// we replicate here:
//
//   1. Struct fields are emitted in declaration order (not alphabetical). We
//      pass an explicit key order per message type.
//   2. The `sig` field IS included as "sig":"" (it has no omitempty).
//   3. A nil map/slice with `omitempty` is omitted; a present map has its keys
//      sorted alphabetically (Go sorts map keys when marshaling).
//   4. HTML characters < > & are escaped as < > &
//      (Go's SetEscapeHTML default is true).
//   5. No insignificant whitespace.

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };

// encodeString matches Go's string escaping, including HTML-escaping of <, >, &.
function encodeString(s: string): string {
  let out = '"';
  for (const ch of s) {
    const code = ch.codePointAt(0)!;
    switch (ch) {
      case '"':
        out += '\\"';
        break;
      case "\\":
        out += "\\\\";
        break;
      case "\n":
        out += "\\n";
        break;
      case "\r":
        out += "\\r";
        break;
      case "\t":
        out += "\\t";
        break;
      case "<":
        out += "\\u003c";
        break;
      case ">":
        out += "\\u003e";
        break;
      case "&":
        out += "\\u0026";
        break;
      default:
        if (code < 0x20) {
          out += "\\u" + code.toString(16).padStart(4, "0");
        } else {
          out += ch;
        }
    }
  }
  return out + '"';
}

// encodeValue serializes a value the way Go would. Objects passed here must
// already be plain maps whose keys we sort (mirroring Go map marshaling). For
// ordered structs, use encodeStruct instead.
function encodeValue(v: Json): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "number") {
    if (!Number.isFinite(v)) throw new Error("cannot encode non-finite number");
    return String(v);
  }
  if (typeof v === "string") return encodeString(v);
  if (Array.isArray(v)) {
    return "[" + v.map(encodeValue).join(",") + "]";
  }
  // Plain object => Go map: keys sorted alphabetically.
  const keys = Object.keys(v).sort();
  const parts = keys.map((k) => encodeString(k) + ":" + encodeValue(v[k]!));
  return "{" + parts.join(",") + "}";
}

// FieldSpec describes one struct field in declaration order.
export interface FieldSpec {
  key: string; // JSON key
  value: Json | undefined; // value; undefined => treated per omitempty
  omitempty?: boolean; // if true and value is empty (nil map/empty slice), skip
}

// encodeStruct serializes fields in the given order, applying Go's omitempty
// semantics for maps/slices (we only use it for `metadata`).
export function encodeStruct(fields: FieldSpec[]): string {
  const parts: string[] = [];
  for (const f of fields) {
    if (f.omitempty && isEmpty(f.value)) continue;
    parts.push(encodeString(f.key) + ":" + encodeValue(f.value as Json));
  }
  return "{" + parts.join(",") + "}";
}

function isEmpty(v: Json | undefined): boolean {
  if (v === undefined || v === null) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.keys(v).length === 0;
  return false;
}
