import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_INTAKE } from "../components/planClient";
import { answerShape, elicitSchema, fromFields, fromForm, missingQuestions, QUESTIONS, toIntake } from "../lib/intakeQuestions";
import type { Intake } from "../lib/types";
import { intake } from "./fixtures";

const answered = (over: Partial<Intake> = {}): Partial<Intake> => ({ ...intake({ hotel: "Back Bay Hotel" }), ...over });

describe("the trip questions", () => {
    it("cover every field of the request, once each, so the form and the MCP server ask the same things", () => {
        const keys = QUESTIONS.map((q) => q.key).sort();
        expect(keys).toEqual(Object.keys({ ...DEFAULT_INTAKE }).sort());
        expect(new Set(QUESTIONS.map((q) => q.field)).size).toBe(QUESTIONS.length);
        expect(Object.keys(answerShape).sort()).toEqual(QUESTIONS.map((q) => q.field).sort());
    });

    it("are where the form takes its labels from", () => {
        const form = readFileSync("components/TripForm.tsx", "utf8");
        // the first day is picked on the calendar (components/DateRange.tsx), the currency typed beside the budget
        for (const q of QUESTIONS) if (q.key !== "currency" && q.key !== "startDate") expect(form).toContain(`question("${q.key}")`);
    });

    it("lists what is still open, and only what applies", () => {
        expect(missingQuestions(answered())).toEqual([]);
        expect(missingQuestions({ destination: "Boston" }).map((q) => q.field)).not.toContain("arrival_time");
        // an answer opens the question that depends on it
        const open = (over: Partial<Intake>) => missingQuestions(answered(over)).map((q) => q.field);
        expect(open({ arrivalAirport: "BOS", arrivalTime: undefined })).toEqual(["arrival_time", "flights_cost"]);
        expect(open({ hotel: "", hotelHelp: undefined })).toEqual(["hotel_help"]);
        expect(open({ getAround: "car", carDailyRate: undefined })).toEqual(["car_daily_rate"]);
        // flying in or out opens the flights' price; the stay's price is always asked, null when not known
        expect(open({ arrivalAirport: "BOS", arrivalTime: "09:00" })).toEqual(["flights_cost"]);
        expect(open({ lodgingNight: undefined })).toEqual(["lodging_per_night"]);
        expect(open({ lodgingNight: null })).toEqual([]);
        // a blank is an answer: no flight, no hotel yet
        expect(open({ arrivalAirport: "" })).toEqual([]);
    });

    it("makes a full request, with questions that did not apply set to their default", () => {
        const done = toIntake(fromFields({ ...Object.fromEntries(QUESTIONS.map((q) => [q.field, answered()[q.key]])), car_daily_rate: 99, currency: "eur" }))!;
        expect(done.currency).toBe("EUR");
        expect(done.carDailyRate).toBe(0);
        expect(done.arrivalTime).toBe("");
        expect(done).not.toHaveProperty("hotelHelp");
        expect(toIntake({ destination: "Boston" })).toBeNull();
    });

    it("checks each answer by its kind", () => {
        expect(answerShape.start_date.safeParse("next friday").success).toBe(false);
        expect(answerShape.pace.safeParse("slow").success).toBe(false);
        expect(answerShape.nights.safeParse(2.5).success).toBe(false);
        expect(answerShape.currency.safeParse("usd").success).toBe(true);
        expect(answerShape.hotel_help.safeParse(true).success).toBe(true);
        // a price may be unknown (null), a budget may not
        expect(answerShape.lodging_per_night.safeParse(null).success).toBe(true);
        expect(answerShape.budget.safeParse(null).success).toBe(false);
        expect(answerShape.budget.description).toContain("flights, the stay, food");
    });

    it("builds an elicitation form for the open questions", () => {
        const answers: Partial<Intake> = { destination: "Boston" };
        const form = elicitSchema(missingQuestions(answers), answers);
        expect(form.type).toBe("object");
        expect(form.properties.pace).toMatchObject({ type: "string", default: "normal" });
        expect((form.properties.pace as { oneOf: unknown[] }).oneOf).toHaveLength(3);
        expect(form.properties.start_date).toMatchObject({ type: "string", format: "date" });
        expect(form.properties.nights).toMatchObject({ type: "integer", minimum: 0, maximum: 14 });
        // the questions an answer in this form can open come along, not required
        for (const f of ["arrival_time", "departure_time", "hotel_help", "car_daily_rate"]) {
            expect(form.properties[f]).toBeDefined();
            expect(form.required).not.toContain(f);
        }
        expect(form.required).toContain("budget");
        expect(form.required).not.toContain("hotel");
        // a blank-able question left empty counts as blank
        expect(fromForm({ budget: 100 }, form)).toMatchObject({ budget: 100, hotel: "", arrivalAirport: "", interests: "", lodgingNight: null, flightsCost: null });
        expect(form.required).not.toContain("lodging_per_night");
    });
});
