import { addressSearchWhere } from "./geo.js";
/* Existing API routes, moved unchanged from the original single-file Worker.
   Returns a Response if a route matched, otherwise null. Auth is checked before this runs. */

export async function handleLegacyApi(request, env, url) {

    /* =====================================================
       HIGHLEVEL CUSTOMER SEARCH
    ===================================================== */

    if (url.pathname === "/api/customers/search") {

      const q =
        (url.searchParams.get("q") || "")
          .trim()
          .toLowerCase();

      if (!q) {
        return Response.json({
          success: true,
          contacts: []
        });
      }

      try {

        // Ask HighLevel to do the search across ALL contacts (not just the first 100).
        const searchGhl = async function(extra) {
          const r = await fetch(
            "https://services.leadconnectorhq.com/contacts/search",
            {
              method: "POST",
              headers: {
                "Authorization": `Bearer ${env.GHL_API_TOKEN}`,
                "Version": "v3",
                "Content-Type": "application/json",
                "Accept": "application/json"
              },
              body: JSON.stringify(Object.assign({ locationId: env.GHL_LOCATION_ID, pageLimit: 100 }, extra))
            }
          );
          return { ok: r.ok, status: r.status, data: await r.json().catch(function() { return {}; }) };
        };

        const qDigits = q.replace(/[^\d]/g, "");
        const looksLikePhone = qDigits.length >= 4 && /^[\d\s+()-]+$/.test(q);
        // 0432 439 997 and +61 432 439 997 are the same number: search on the part they share.
        const phoneCore = qDigits.replace(/^(61|0)/, "");

        let allContacts = [];
        let serverMatched = false;
        const first = await searchGhl({ page: 1, query: looksLikePhone ? phoneCore : q });

        if (first.ok) {
          allContacts = first.data.contacts || [];
          serverMatched = true;
        } else {
          // HighLevel refused the search term: fall back to reading the contact list page by page.
          for (let page = 1; page <= 10; page++) {
            const r = await searchGhl({ page: page });
            if (!r.ok) {
              if (page === 1) {
                return Response.json({ success: false, status: r.status, error: r.data }, { status: r.status });
              }
              break;
            }
            const list = r.data.contacts || [];
            allContacts = allContacts.concat(list);
            if (list.length < 100) break;
          }
        }

        const isLocalMatch = function(contact) {
          const name = (contact.contactName || [contact.firstName, contact.lastName].filter(Boolean).join(" ")).toLowerCase();
          const email = (contact.email || "").toLowerCase();
          const phone = (contact.phone || "").replace(/[^\d]/g, "").replace(/^(61|0)/, "");
          return name.includes(q) || email.includes(q) || (looksLikePhone && phoneCore && phone.includes(phoneCore));
        };

        // HighLevel's own matches are trusted; exact matches are listed first.
        const ordered = serverMatched
          ? allContacts.filter(isLocalMatch).concat(allContacts.filter(function(c) { return !isLocalMatch(c); }))
          : allContacts.filter(isLocalMatch);

        const matches =
          ordered

            .slice(0, 20)

            .map(function(contact) {

              const firstName =
                contact.firstName || "";

              const lastName =
                contact.lastName || "";

              const name =
                contact.contactName ||
                [firstName, lastName]
                  .filter(Boolean)
                  .join(" ") ||
                contact.phone ||
                contact.email ||
                "Unnamed Contact";

              const initials =
                [firstName, lastName]
                  .filter(Boolean)
                  .map(function(value) {
                    return value
                      .charAt(0)
                      .toUpperCase();
                  })
                  .join("")
                  .slice(0, 2) ||
                name.charAt(0).toUpperCase();

              const address =
                [
                  contact.address,
                  contact.city,
                  contact.state,
                  contact.postalCode
                ]
                  .filter(Boolean)
                  .join(", ");

              const customFields =
                contact.customFields || [];


              function getCustomField(fieldId) {

                const field =
                  customFields.find(function(item) {
                    return item.id === fieldId;
                  });

                return field
                  ? field.value
                  : "";
              }


              return {

                id: contact.id,

                firstName: firstName,
                lastName: lastName,

                name: name,
                initials: initials,

                phone:
                  contact.phone || "",

                email:
                  contact.email || "",

                address: address,

                tags:
                  contact.tags || [],

                type:
                  contact.type || "",


                customerType:
                  getCustomField(
                    "hvtPe60LZgCAwn0TJ3Cs"
                  ),

                lastServiceType:
                  getCustomField(
                    "kHYgRkCTUJmNcduIbwR1"
                  ),

                lastServiceDate:
                  getCustomField(
                    "enpyAG9cK55PA0WzVosu"
                  ),

                nextServiceDue:
                  getCustomField(
                    "nm6RmCPWs95RxwULddZB"
                  ),

                marketingConsent:
                  getCustomField(
                    "arDSnZyudUGFEdSfyQIc"
                  ),

                googleReviewStatus:
                  getCustomField(
                    "l54g0y8taSXEjZVI0kBz"
                  )

              };

            });


        return Response.json({
          success: true,
          contacts: matches,
          total: matches.length
        });

      } catch (error) {

        console.error(
          "Customer search error:",
          error
        );

        return Response.json(
          {
            success: false,
            error: "Unable to search customers."
          },
          {
            status: 500
          }
        );

      }

    }

    /* =====================================================
       HIGHLEVEL CREATE CUSTOMER
    ===================================================== */

    if (
      url.pathname === "/api/customers/create" &&
      request.method === "POST"
    ) {

      try {

        const body = await request.json();

        const firstName = (body.firstName || "").trim();
        const lastName = (body.lastName || "").trim();
        const phone = (body.phone || "").trim();
        const email = (body.email || "").trim();
        const customerType = (body.customerType || "").trim();

        const address = body.address || {};

        if (!firstName && !lastName) {
          return Response.json(
            {
              success: false,
              error: "First name or last name is required."
            },
            {
              status: 400
            }
          );
        }

        if (!customerType) {
          return Response.json(
            {
              success: false,
              error: "Customer Type is required."
            },
            {
              status: 400
            }
          );
        }

        const payload = {

          locationId: env.GHL_LOCATION_ID,

          firstName: firstName,
          lastName: lastName,

          phone: phone || undefined,
          email: email || undefined,

          address1: address.streetAddress || undefined,
          city: address.suburb || undefined,
          state: address.state || undefined,
          postalCode: address.postcode || undefined,
          country: "AU",

          source: "Operations Interface",

          customFields: [
            {
              id: "hvtPe60LZgCAwn0TJ3Cs",
              fieldValue: customerType
            }
          ]

        };

        Object.keys(payload).forEach(function(key) {
          if (payload[key] === undefined) {
            delete payload[key];
          }
        });

        const ghlResponse = await fetch(
          "https://services.leadconnectorhq.com/contacts/",
          {
            method: "POST",
            headers: {
              "Authorization": `Bearer ${env.GHL_API_TOKEN}`,
              "Version": "v3",
              "Content-Type": "application/json",
              "Accept": "application/json"
            },
            body: JSON.stringify(payload)
          }
        );

        const data = await ghlResponse.json();

        if (!ghlResponse.ok) {

          console.error(
            "HighLevel create customer error:",
            data
          );

          return Response.json(
            {
              success: false,
              status: ghlResponse.status,
              error:
                data.message ||
                data.msg ||
                "HighLevel could not create the customer."
            },
            {
              status: ghlResponse.status
            }
          );

        }

        return Response.json({
          success: true,
          contact: data.contact || null
        });

      } catch (error) {

        console.error(
          "Create customer error:",
          error
        );

        return Response.json(
          {
            success: false,
            error: "Unable to create customer."
          },
          {
            status: 500
          }
        );

      }

    }

    /* =====================================================
       QUEENSLAND ADDRESS SEARCH
    ===================================================== */

    if (url.pathname === "/api/address-search") {

      const q =
        (url.searchParams.get("q") || "")
          .trim();

      if (q.length < 3) {
        return Response.json({
          success: true,
          suggestions: []
        });
      }


      try {

        // Update 114: word by word, units and abbreviations understood (src/routes/geo.js addressSearchWhere).
        const built = addressSearchWhere(q);
        if (!built) return Response.json({ success: true, suggestions: [] });
        const where = built.where;


        const params =
          new URLSearchParams({

            where: where,

            outFields:
              "address,unit_number,street_number,street_full,locality,state,latitude,longitude",

            returnGeometry: "false",

            resultRecordCount: "30",

            f: "json"

          });


        const endpoint =
          "https://spatial-gis.information.qld.gov.au/arcgis/rest/services/Basemaps/FoundationData/FeatureServer/0/query?" +
          params.toString();


        const response =
          await fetch(
            endpoint,
            {
              headers: {
                "Accept": "application/json"
              }
            }
          );


        const data =
          await response.json();


        if (
          !response.ok ||
          data.error
        ) {

          return Response.json(
            {
              success: false,
              error:
                data.error ||
                "Address search failed"
            },
            {
              status: 500
            }
          );

        }


        const suggestions =
          (data.features || [])

            .map(function(feature) {

              const a =
                feature.attributes || {};

              return {

                address:
                  a.address || "",

                // update 114: a unit comes back as "9/86" so it's kept when the address is filled in
                streetNumber:
                  (a.unit_number ? a.unit_number + "/" : "") + (a.street_number || ""),

                unit:
                  a.unit_number || "",

                street:
                  a.street_full || "",

                suburb:
                  a.locality || "",

                state:
                  a.state || "",

                latitude:
                  a.latitude || null,

                longitude:
                  a.longitude || null

              };

            })

            .filter(function(item) {
              return item.address;
            })
            // the house before its units (unless a unit was typed), lowest unit first; at most 10
            .sort(function(x, y) {
              return (x.unit ? 1 : 0) - (y.unit ? 1 : 0) || (Number(x.unit) || 0) - (Number(y.unit) || 0);
            })
            .slice(0, 10);


        return Response.json({
          success: true,
          suggestions: suggestions
        });

      } catch (error) {

        console.error(
          "Address search error:",
          error
        );

        return Response.json(
          {
            success: false,
            error: "Address search failed"
          },
          {
            status: 500
          }
        );

      }

    }



    /* =====================================================
       QUEENSLAND POSTCODE LOOKUP
    ===================================================== */

    if (url.pathname === "/api/postcode") {

      const suburb =
        (url.searchParams.get("suburb") || "")
          .trim();


      if (!suburb) {

        return Response.json({
          success: true,
          postcode: ""
        });

      }


      const apiUrl =
        "https://www.data.qld.gov.au/api/3/action/datastore_search_sql?sql=" +
        encodeURIComponent(

          "SELECT postcode, locality, state_code " +

          "FROM \"53537486-245a-4e4a-b7cd-7b2bdacdd896\" " +

          "WHERE UPPER(locality) = '" +

          suburb
            .toUpperCase()
            .replace(/'/g, "''") +

          "' AND state_code = 'QLD' " +

          "LIMIT 10"

        );


      try {

        const response =
          await fetch(
            apiUrl,
            {
              headers: {
                "Accept":
                  "application/json"
              }
            }
          );


        const data =
          await response.json();


        if (
          !response.ok ||
          !data.success ||
          !data.result ||
          !data.result.records
        ) {

          throw new Error(
            "Postcode lookup failed"
          );

        }


        const records =
          data.result.records;


        return Response.json({

          success: true,

          postcode:
            records.length
              ? String(
                  records[0].postcode || ""
                )
              : ""

        });


      } catch (error) {

        console.error(
          "Postcode lookup error:",
          error
        );


        return Response.json(
          {
            success: false,
            postcode: "",
            error:
              "Postcode lookup failed"
          },
          {
            status: 500
          }
        );

      }

    }

    /* =====================================================
       QUEENSLAND SUBURB SEARCH
    ===================================================== */

    if (url.pathname === "/api/suburb-search") {

      const q =
        (url.searchParams.get("q") || "")
          .trim();

      if (q.length < 2) {

        return Response.json({
          success: true,
          suburbs: []
        });

      }

      const apiUrl =
        "https://www.data.qld.gov.au/api/3/action/datastore_search_sql?sql=" +
        encodeURIComponent(

          "SELECT DISTINCT locality " +

          "FROM \"53537486-245a-4e4a-b7cd-7b2bdacdd896\" " +

          "WHERE UPPER(locality) LIKE '" +

          q
            .toUpperCase()
            .replace(/'/g, "''") +

          "%' " +

          "AND state_code = 'QLD' " +

          "ORDER BY locality " +

          "LIMIT 15"

        );

      try {

        const response =
          await fetch(
            apiUrl,
            {
              headers: {
                "Accept":
                  "application/json"
              }
            }
          );

        const data =
          await response.json();

        if (
          !response.ok ||
          !data.success ||
          !data.result ||
          !data.result.records
        ) {

          throw new Error(
            "Suburb search failed"
          );

        }

        const suburbs =
          data.result.records

            .map(function(record) {
              return record.locality || "";
            })

            .filter(Boolean);

        return Response.json({
          success: true,
          suburbs: suburbs
        });

      } catch (error) {

        console.error(
          "Suburb search error:",
          error
        );

        return Response.json(
          {
            success: false,
            suburbs: [],
            error: "Suburb search failed"
          },
          {
            status: 500
          }
        );

      }

    }

    /* =====================================================
       WEATHER LOOKUP
    ===================================================== */

    if (url.pathname === "/api/weather") {

      const suburb =
        (url.searchParams.get("suburb") || "").trim();

      const date =
        (url.searchParams.get("date") || "").trim();

      const time =
        (url.searchParams.get("time") || "12:00").trim();

      if (!suburb || !date) {

        return Response.json(
          {
            success: false,
            error: "Suburb and date are required."
          },
          {
            status: 400
          }
        );

      }

      try {

        // New: exact coordinates (from the QLD address search) skip geocoding.
        const latParam = Number(url.searchParams.get("lat"));
        const lonParam = Number(url.searchParams.get("lon"));
        const hasCoords =
          url.searchParams.get("lat") && url.searchParams.get("lon") &&
          Number.isFinite(latParam) && Number.isFinite(lonParam);

        let results = [];

        if (!hasCoords) {

          const geoUrl =
            new URL(
              "https://geocoding-api.open-meteo.com/v1/search"
            );

          geoUrl.searchParams.set("name", suburb);
          geoUrl.searchParams.set("country", "AU");
          geoUrl.searchParams.set("count", "10");
          geoUrl.searchParams.set("language", "en");

          const geoResponse =
            await fetch(geoUrl.toString());

          const geoData =
            await geoResponse.json();

          results =
            geoData.results || [];

        }

        const match =
          (hasCoords && {
            name: suburb,
            admin1: "Queensland",
            latitude: latParam,
            longitude: lonParam
          }) ||
          results.find(function(item) {
            return (
              (item.admin1 || "")
                .toLowerCase()
                .includes("queensland")
            );
          }) ||
          results[0];

        if (!match) {

          return Response.json(
            {
              success: false,
              error: "Suburb not found."
            },
            {
              status: 404
            }
          );

        }

        function toUtcDate(dateString) {

          const parts =
            dateString
              .split("-")
              .map(Number);

          return Date.UTC(
            parts[0],
            parts[1] - 1,
            parts[2]
          );

        }

        const todayString =
          new Date()
            .toLocaleDateString(
              "en-CA",
              {
                timeZone: "Australia/Brisbane"
              }
            );

        const diffDays =
          Math.round(
            (
              toUtcDate(todayString) -
              toUtcDate(date)
            ) / 86400000
          );

        if (diffDays > 92) {

          return Response.json(
            {
              success: false,
              error: "Weather history is only available for the past 92 days."
            },
            {
              status: 400
            }
          );

        }

        if (diffDays < -16) {

          return Response.json(
            {
              success: false,
              error: "Weather forecasts are only available up to 16 days ahead."
            },
            {
              status: 400
            }
          );

        }

        const pastDays =
          diffDays > 0
            ? diffDays
            : 0;

        const forecastDays =
          diffDays <= 0
            ? Math.abs(diffDays) + 1
            : 1;

        const weatherUrl =
          new URL(
            "https://api.open-meteo.com/v1/forecast"
          );

        weatherUrl.searchParams.set(
          "latitude",
          match.latitude
        );

        weatherUrl.searchParams.set(
          "longitude",
          match.longitude
        );

        weatherUrl.searchParams.set(
          "hourly",
          "temperature_2m,precipitation,windspeed_10m,winddirection_10m"
        );

        weatherUrl.searchParams.set(
          "timezone",
          "Australia/Brisbane"
        );

        weatherUrl.searchParams.set(
          "past_days",
          String(pastDays)
        );

        weatherUrl.searchParams.set(
          "forecast_days",
          String(forecastDays)
        );

        const weatherResponse =
          await fetch(
            weatherUrl.toString()
          );

        const weatherData =
          await weatherResponse.json();

        if (
          !weatherResponse.ok ||
          !weatherData.hourly
        ) {

          throw new Error(
            "Weather lookup failed"
          );

        }

        const targetIso =
          date + "T" + time;

        const times =
          weatherData.hourly.time;

        let index =
          times.indexOf(targetIso);

        if (index === -1) {

          const targetMs =
            new Date(targetIso).getTime();

          let closestDiff =
            Infinity;

          times.forEach(
            function(entry, entryIndex) {

              const diff =
                Math.abs(
                  new Date(entry).getTime() -
                  targetMs
                );

              if (diff < closestDiff) {

                closestDiff = diff;
                index = entryIndex;

              }

            }
          );

        }

        if (
          index === -1 ||
          index === null ||
          index === undefined
        ) {

          throw new Error(
            "No weather data available for that time."
          );

        }

        const directions = [
          "N", "NNE", "NE", "ENE",
          "E", "ESE", "SE", "SSE",
          "S", "SSW", "SW", "WSW",
          "W", "WNW", "NW", "NNW"
        ];

        const windDegrees =
          weatherData.hourly.winddirection_10m[index];

        const windCompass =
          directions[
            Math.round(windDegrees / 22.5) % 16
          ];

        const precipitation =
          weatherData.hourly.precipitation[index];

        return Response.json({

          success: true,

          suburb:
            match.name,

          state:
            match.admin1 || "",

          matchedTime:
            times[index],

          temperature:
            weatherData.hourly.temperature_2m[index],

          windSpeed:
            weatherData.hourly.windspeed_10m[index],

          windDirection:
            windDegrees,

          windDirectionCompass:
            windCompass,

          precipitation:
            precipitation,

          wasRaining:
            precipitation > 0

        });

      } catch (error) {

        console.error(
          "Weather lookup error:",
          error
        );

        return Response.json(
          {
            success: false,
            error: "Unable to retrieve weather conditions."
          },
          {
            status: 500
          }
        );

      }

    }

    /* =====================================================
       HIGHLEVEL CALENDAR AVAILABILITY
    ===================================================== */

    if (url.pathname === "/api/calendar/slots") {

      const startDate =
        url.searchParams.get("startDate");

      const endDate =
        url.searchParams.get("endDate");

      if (!startDate || !endDate) {

        return Response.json(
          {
            success: false,
            error: "Start date and end date are required."
          },
          {
            status: 400
          }
        );

      }


      try {

        const calendarUrl =
          new URL(
            "https://services.leadconnectorhq.com/calendars/" +
            env.GHL_CALENDAR_ID +
            "/free-slots"
          );


        calendarUrl.searchParams.set(
          "startDate",
          startDate
        );

        calendarUrl.searchParams.set(
          "endDate",
          endDate
        );

        calendarUrl.searchParams.set(
          "timezone",
          "Australia/Brisbane"
        );


        const ghlResponse =
          await fetch(
            calendarUrl.toString(),
            {
              method: "GET",

              headers: {
                "Authorization":
                  `Bearer ${env.GHL_API_TOKEN}`,

                "Version":
                  "2021-04-15",

                "Accept":
                  "application/json"
              }
            }
          );


        const data =
          await ghlResponse.json();


        if (!ghlResponse.ok) {

          console.error(
            "HighLevel calendar availability error:",
            data
          );

          return Response.json(
            {
              success: false,
              status: ghlResponse.status,
              error:
                data.message ||
                data.msg ||
                "Unable to retrieve available times."
            },
            {
              status: ghlResponse.status
            }
          );

        }


        return Response.json({
          success: true,
          slots: data
        });


      } catch (error) {

        console.error(
          "Calendar availability error:",
          error
        );

        return Response.json(
          {
            success: false,
            error: "Unable to retrieve available times."
          },
          {
            status: 500
          }
        );

      }

    }

    /* =====================================================
       HIGHLEVEL CREATE BOOKING
    ===================================================== */

    if (
      url.pathname === "/api/calendar/book" &&
      request.method === "POST"
    ) {

      try {

        const body =
          await request.json();


        if (
          !body.contactId ||
          !body.startTime ||
          !body.endTime ||
          !body.title
        ) {

          return Response.json(
            {
              success: false,
              error:
                "Customer, service, date and time are required."
            },
            {
              status: 400
            }
          );

        }


        const payload = {

          calendarId:
            env.GHL_CALENDAR_ID,

          locationId:
            env.GHL_LOCATION_ID,

          contactId:
            body.contactId,

          startTime:
            body.startTime,

          endTime:
            body.endTime,

          title:
            body.title,

          appointmentStatus:
            "confirmed",

          address:
            body.address || "",

          notes:
            body.notes || ""

        };


        const ghlResponse =
          await fetch(
            "https://services.leadconnectorhq.com/calendars/events/appointments",
            {
              method: "POST",

              headers: {

                "Authorization":
                  `Bearer ${env.GHL_API_TOKEN}`,

                "Version":
                  "2021-04-15",

                "Content-Type":
                  "application/json",

                "Accept":
                  "application/json"

              },

              body:
                JSON.stringify(payload)
            }
          );


        const data =
          await ghlResponse.json();


        if (!ghlResponse.ok) {

          console.error(
            "HighLevel booking error:",
            data
          );

          return Response.json(
            {
              success: false,
              status:
                ghlResponse.status,

              error:
                data.message ||
                data.msg ||
                "HighLevel could not create the booking."
            },
            {
              status:
                ghlResponse.status
            }
          );

        }


        return Response.json({
          success: true,
          appointment: data
        });


      } catch (error) {

        console.error(
          "Create booking error:",
          error
        );


        return Response.json(
          {
            success: false,
            error:
              "Unable to create the booking."
          },
          {
            status: 500
          }
        );

      }

    }
    
        /* =====================================================
       HIGHLEVEL UPCOMING JOBS
    ===================================================== */

    if (url.pathname === "/api/jobs/upcoming") {

      try {

        const now =
          Date.now();

        const ninetyDaysFromNow =
          now +
          (90 * 24 * 60 * 60 * 1000);

        const startTime =
          url.searchParams.get("startTime") ||
          String(now);

        const endTime =
          url.searchParams.get("endTime") ||
          String(ninetyDaysFromNow);

        const jobsUrl =
          new URL(
            "https://services.leadconnectorhq.com/calendars/events"
          );

        jobsUrl.searchParams.set(
          "locationId",
          env.GHL_LOCATION_ID
        );

        jobsUrl.searchParams.set(
          "calendarId",
          env.GHL_CALENDAR_ID
        );

        jobsUrl.searchParams.set(
          "startTime",
          startTime
        );

        jobsUrl.searchParams.set(
          "endTime",
          endTime
        );

        const ghlResponse =
          await fetch(
            jobsUrl.toString(),
            {
              method: "GET",

              headers: {
                "Authorization":
                  "Bearer " +
                  env.GHL_API_TOKEN,

                "Version":
                  "2021-04-15",

                "Accept":
                  "application/json"
              }
            }
          );

        const data =
          await ghlResponse.json();

        if (!ghlResponse.ok) {

          console.error(
            "HighLevel upcoming jobs error:",
            data
          );

          return Response.json(
            {
              success: false,

              status:
                ghlResponse.status,

              error:
                data.message ||
                data.msg ||
                "Unable to retrieve upcoming jobs."
            },
            {
              status:
                ghlResponse.status
            }
          );

        }

        return Response.json({
          success: true,

          events:
            data.events ||
            data.appointments ||
            []
        });

      } catch (error) {

        console.error(
          "Upcoming jobs error:",
          error
        );

        return Response.json(
          {
            success: false,

            error:
              "Unable to retrieve upcoming jobs."
          },
          {
            status: 500
          }
        );

      }

    }

        /* =====================================================
       HIGHLEVEL GET CUSTOMER
    ===================================================== */

    if (url.pathname === "/api/customers/get") {

      const customerId =
        url.searchParams.get("id");

      if (!customerId) {

        return Response.json(
          {
            success: false,
            error: "Customer ID is required."
          },
          {
            status: 400
          }
        );

      }

      try {

        const ghlResponse =
          await fetch(
            "https://services.leadconnectorhq.com/contacts/" +
            encodeURIComponent(customerId),
            {
              method: "GET",

              headers: {
                "Authorization":
                  "Bearer " +
                  env.GHL_API_TOKEN,

                "Version":
                  "2021-07-28",

                "Accept":
                  "application/json"
              }
            }
          );

        const data =
          await ghlResponse.json();

        if (!ghlResponse.ok) {

          return Response.json(
            {
              success: false,

              status:
                ghlResponse.status,

              error:
                data.message ||
                data.msg ||
                "Unable to retrieve the customer."
            },
            {
              status:
                ghlResponse.status
            }
          );

        }

        const contact =
          data.contact || data;

        const customerName =
          contact.contactName ||
          [
            contact.firstName,
            contact.lastName
          ]
            .filter(Boolean)
            .join(" ") ||
          "Unnamed Customer";

        return Response.json({
          success: true,

          customer: {
            id:
              contact.id ||
              customerId,

            name:
              customerName,

            phone:
              contact.phone || "",

            email:
              contact.email || ""
          }
        });

      } catch (error) {

        console.error(
          "Get customer error:",
          error
        );

        return Response.json(
          {
            success: false,
            error:
              "Unable to retrieve the customer."
          },
          {
            status: 500
          }
        );

      }

    }
    /* =====================================================
       HIGHLEVEL COMPLETE SERVICE
    ===================================================== */

    if (
      url.pathname === "/api/jobs/complete" &&
      request.method === "POST"
    ) {
      try {
        const body = await request.json();

        if (!body.appointmentId || !body.contactId || !body.lastServiceType || !body.lastServiceDate) {
          return Response.json(
            { success: false, error: "Required completion details are missing." },
            { status: 400 }
          );
        }

        const appointmentResponse = await fetch(
          "https://services.leadconnectorhq.com/calendars/events/appointments/" +
            encodeURIComponent(body.appointmentId),
          {
            method: "PUT",
            headers: {
              "Authorization": "Bearer " + env.GHL_API_TOKEN,
              "Version": "2021-04-15",
              "Content-Type": "application/json",
              "Accept": "application/json"
            },
            body: JSON.stringify({ appointmentStatus: "showed" })
          }
        );

        const appointmentData = await appointmentResponse.json();

        if (!appointmentResponse.ok) {
          return Response.json(
            {
              success: false,
              stage: "appointment",
              error: appointmentData.message || "Unable to update appointment status."
            },
            { status: appointmentResponse.status }
          );
        }

        const customFields = [
          { id: "kHYgRkCTUJmNcduIbwR1", fieldValue: body.lastServiceType },
          { id: "enpyAG9cK55PA0WzVosu", fieldValue: body.lastServiceDate },
          { id: "nm6RmCPWs95RxwULddZB", fieldValue: body.nextServiceDue || "" }
        ];

        const contactResponse = await fetch(
          "https://services.leadconnectorhq.com/contacts/" +
            encodeURIComponent(body.contactId),
          {
            method: "PUT",
            headers: {
              "Authorization": "Bearer " + env.GHL_API_TOKEN,
              "Version": "2021-07-28",
              "Content-Type": "application/json",
              "Accept": "application/json"
            },
            body: JSON.stringify({ customFields: customFields })
          }
        );

        const contactData = await contactResponse.json();

        if (!contactResponse.ok) {
          return Response.json(
            {
              success: false,
              stage: "contact",
              error: contactData.message || "Unable to update customer service fields."
            },
            { status: contactResponse.status }
          );
        }

        const nurtureResponse = await fetch(
          "https://services.leadconnectorhq.com/contacts/" +
            encodeURIComponent(body.contactId) +
            "/tags",
          {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + env.GHL_API_TOKEN,
              "Version": "2021-07-28",
              "Content-Type": "application/json",
              "Accept": "application/json"
            },
            body: JSON.stringify({
              tags: ["service-completed-12-month-nurture"]
            })
          }
        );

        const nurtureText = await nurtureResponse.text();
        let nurtureData = {};

        if (nurtureText) {
          try {
            nurtureData = JSON.parse(nurtureText);
          } catch (error) {
            nurtureData = { message: nurtureText };
          }
        }

        if (!nurtureResponse.ok) {
          return Response.json(
            {
              success: false,
              stage: "nurture-workflow",
              serviceUpdated: true,
              error: nurtureData.message || "The service was completed, but GHL automation could not be started."
            },
            { status: nurtureResponse.status }
          );
        }

        return Response.json({
          success: true,
          appointment: appointmentData,
          contact: contactData,
          nurtureTagAdded: true
        });

      } catch (error) {
        console.error("Complete service error:", error);
        return Response.json(
          { success: false, error: "Unable to complete the service." },
          { status: 500 }
        );
      }
    }

    /* =====================================================
       HIGHLEVEL SEND QUOTE
    ===================================================== */

    if (
      url.pathname === "/api/quotes/send" &&
      request.method === "POST"
    ) {

      try {

        const body = await request.json();

        if (
          !body.contactId ||
          !body.method ||
          !body.message
        ) {

          return Response.json(
            {
              success: false,
              error: "Customer, method and quote details are required."
            },
            { status: 400 }
          );

        }

        const messageType =
          body.method === "email"
            ? "Email"
            : "SMS";

        const payload = {
          type: messageType,
          contactId: body.contactId
        };

        if (messageType === "Email") {

          payload.subject =
            body.subject || "Your Quote";

          payload.html =
            String(body.message).replace(/\n/g, "<br>");

        } else {

          payload.message =
            body.message;

        }

        const ghlResponse = await fetch(
          "https://services.leadconnectorhq.com/conversations/messages",
          {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + env.GHL_API_TOKEN,
              "Version": "2021-04-15",
              "Content-Type": "application/json",
              "Accept": "application/json"
            },
            body: JSON.stringify(payload)
          }
        );

        const data = await ghlResponse.json();

        if (!ghlResponse.ok) {

          console.error(
            "HighLevel send quote error:",
            data
          );

          return Response.json(
            {
              success: false,
              status: ghlResponse.status,
              error:
                data.message ||
                data.msg ||
                "HighLevel could not send the quote."
            },
            { status: ghlResponse.status }
          );

        }

        try {

          await fetch(
            "https://services.leadconnectorhq.com/contacts/" +
              encodeURIComponent(body.contactId) +
              "/notes",
            {
              method: "POST",
              headers: {
                "Authorization": "Bearer " + env.GHL_API_TOKEN,
                "Version": "2021-07-28",
                "Content-Type": "application/json",
                "Accept": "application/json"
              },
              body: JSON.stringify({
                body:
                  "Quote sent (" +
                  messageType +
                  "):\n\n" +
                  body.message
              })
            }
          );

        } catch (noteError) {

          console.error(
            "Quote note error:",
            noteError
          );

        }

        return Response.json({
          success: true,
          message: data
        });

      } catch (error) {

        console.error(
          "Send quote error:",
          error
        );

        return Response.json(
          {
            success: false,
            error: "Unable to send the quote."
          },
          { status: 500 }
        );

      }

    }

    /* =====================================================
       HIGHLEVEL CREATE AND SEND INVOICE
    ===================================================== */

    if (
      url.pathname === "/api/invoices/create" &&
      request.method === "POST"
    ) {

      try {

        const body = await request.json();

        if (
          !body.contactId ||
          !body.method ||
          !Array.isArray(body.items) ||
          !body.items.length
        ) {

          return Response.json(
            {
              success: false,
              error: "Customer, items and send method are required."
            },
            { status: 400 }
          );

        }

        if (!env.GHL_USER_ID) {

          return Response.json(
            {
              success: false,
              error:
                "This Worker is missing the GHL_USER_ID setting required to send invoices."
            },
            { status: 500 }
          );

        }

        const today =
          new Date()
            .toLocaleDateString(
              "en-CA",
              { timeZone: "Australia/Brisbane" }
            );

        const dueDateObj = new Date();

        dueDateObj.setUTCDate(
          dueDateObj.getUTCDate() + 14
        );

        const dueDate =
          dueDateObj
            .toISOString()
            .slice(0, 10);

        const invoiceItems =
          body.items.map(function(item) {

            return {
              name: item.description || "Service",
              currency: "AUD",
              amount: Number(item.price) || 0,
              qty: Number(item.qty) || 1,
              taxInclusive: false,
              taxes: [
                {
                  name: "GST",
                  rate: 10,
                  calculation: "exclusive"
                }
              ]
            };

          });

        const businessDetails = {

          name: "Booma Pest Control",

          phoneNo:
            env.BUSINESS_PHONE || undefined,

          address:
            env.BUSINESS_ADDRESS || undefined,

          website:
            env.BUSINESS_WEBSITE || undefined

        };

        Object.keys(businessDetails).forEach(function(key) {
          if (businessDetails[key] === undefined) {
            delete businessDetails[key];
          }
        });

        const contactDetails = {

          id: body.contactId,

          name: body.customerName || "",

          phoneNo:
            body.customerPhone || undefined,

          email:
            body.customerEmail || undefined

        };

        Object.keys(contactDetails).forEach(function(key) {
          if (contactDetails[key] === undefined) {
            delete contactDetails[key];
          }
        });

        const createPayload = {

          altId: env.GHL_LOCATION_ID,
          altType: "location",

          name:
            "Invoice for " +
            (body.customerName || "Customer"),

          businessDetails: businessDetails,

          currency: "AUD",

          items: invoiceItems,

          discount: {
            value: 0,
            type: "percentage"
          },

          termsNotes:
            body.notes
              ? "<p>" +
                String(body.notes).replace(/</g, "&lt;") +
                "</p>"
              : "",

          title: "INVOICE",

          contactDetails: contactDetails,

          issueDate: today,
          dueDate: dueDate,

          sentTo: {

            email:
              body.customerEmail
                ? [body.customerEmail]
                : [],

            phoneNo:
              body.customerPhone
                ? [body.customerPhone]
                : []

          },

          liveMode: true,
          automaticTaxesEnabled: false

        };

        const createResponse = await fetch(
          "https://services.leadconnectorhq.com/invoices/",
          {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + env.GHL_API_TOKEN,
              "Version": "v3",
              "Content-Type": "application/json",
              "Accept": "application/json"
            },
            body: JSON.stringify(createPayload)
          }
        );

        const createData = await createResponse.json();

        if (!createResponse.ok) {

          console.error(
            "HighLevel create invoice error:",
            createData
          );

          return Response.json(
            {
              success: false,
              stage: "create",
              error:
                createData.message ||
                createData.msg ||
                "HighLevel could not create the invoice."
            },
            { status: createResponse.status }
          );

        }

        const invoiceId = createData._id;

        const sendAction =
          body.method === "email"
            ? "email"
            : body.method === "sms"
              ? "sms"
              : "sms_and_email";

        const sendResponse = await fetch(
          "https://services.leadconnectorhq.com/invoices/" +
            encodeURIComponent(invoiceId) +
            "/send",
          {
            method: "POST",
            headers: {
              "Authorization": "Bearer " + env.GHL_API_TOKEN,
              "Version": "v3",
              "Content-Type": "application/json",
              "Accept": "application/json"
            },
            body: JSON.stringify({
              altId: env.GHL_LOCATION_ID,
              altType: "location",
              userId: env.GHL_USER_ID,
              action: sendAction,
              liveMode: true
            })
          }
        );

        const sendData = await sendResponse.json();

        if (!sendResponse.ok) {

          console.error(
            "HighLevel send invoice error:",
            sendData
          );

          return Response.json(
            {
              success: false,
              stage: "send",
              invoiceCreated: true,
              invoiceId: invoiceId,
              error:
                sendData.message ||
                sendData.msg ||
                "The invoice was created but could not be sent."
            },
            { status: sendResponse.status }
          );

        }

        return Response.json({
          success: true,
          invoiceId: invoiceId,
          invoice: sendData.invoice || createData
        });

      } catch (error) {

        console.error(
          "Create invoice error:",
          error
        );

        return Response.json(
          {
            success: false,
            error: "Unable to create the invoice."
          },
          { status: 500 }
        );

      }

    }

  return null;
}
