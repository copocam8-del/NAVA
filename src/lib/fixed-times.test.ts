import { describe, expect, it } from "vitest";
import { formatMinute, parseDayTimes, parseWeek, weekText } from "./fixed-times";

describe("horarios fijos: leer lo que escribe la dueña", () => {
  it("acepta varias formas y devuelve minutos ordenados y sin repetir", () => {
    expect(parseDayTimes("16:00, 10, 12:30", "Lunes")).toEqual({ minutes: [600, 750, 960] });
    expect(parseDayTimes("10hs y 12.30 10:00", "Lunes")).toEqual({ minutes: [600, 750] });
    expect(parseDayTimes("  ", "Lunes")).toEqual({ minutes: [] });
  });
  it("rechaza horas inválidas o fuera de los pasos de 5 minutos, con el día en el mensaje", () => {
    expect(parseDayTimes("25:00", "Martes")).toEqual({ error: "Martes: «25:00» no es una hora válida." });
    expect(parseDayTimes("10:07", "Martes")).toEqual({ error: "Martes: las horas van en pasos de 5 minutos («10:07»)." });
    expect("error" in parseDayTimes("diez", "Martes")).toBe(true);
  });
  it("arma la semana para la base y la vuelve a mostrar", () => {
    const form: Record<string, string> = { d1: "10:00, 12:00, 16:00", d6: "9" };
    expect(parseWeek((k) => form[k])).toEqual({ times: [
      { weekday: 1, minute: 600 }, { weekday: 1, minute: 720 }, { weekday: 1, minute: 960 }, { weekday: 6, minute: 540 },
    ] });
    expect(weekText([{ weekday: 1, start_minute: 960 }, { weekday: 1, start_minute: 600 }])[1]).toBe("10:00, 16:00");
    expect(formatMinute(570)).toBe("09:30");
  });
});
