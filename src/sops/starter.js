// Update 78: the starter Standard Operating Procedures (drafted 5 Dec 2026 against Queensland law in force on that date).
// Each business reviews and edits these in Settings › Team › SOPs before publishing them for technicians to sign.
// Wording: "# " heading, "## " sub-heading, "- " bullet, "1. " numbered step, **bold**. Booma's name/phone are swapped for
// another business's by genericise() (update 69).
//
// Main sources (checked 5 Dec 2026):
// - Medicines and Poisons Act 2019 and Medicines and Poisons (Pest Management Activities) Regulation 2021 (Qld), current as at 30 Oct 2026
// - Work Health and Safety Act 2011 and Regulation 2011 (Qld); Managing risks of hazardous chemicals in the workplace Code of Practice 2021
// - Electrical Safety Regulation 2013 (Qld) part 6 div 7 (domestic roof spaces, from 1 Jan 2025) and the Electrical Safety Office guidance note
// - Queensland Building and Construction Commission Act 1991 (termite management licences); AS 3660.1, AS 3660.2, AS 4349.3
// - Electronic Transactions (Queensland) Act 2001 (electronic signatures)

export const SOP_SOURCES_CHECKED = "2026-12-05";

export const STARTER_SOPS = [
{
  key: "about",
  title: "About these procedures",
  ref: "SOP 00",
  body: `# Why we have SOPs
These Standard Operating Procedures (SOPs) set out how Booma Pest Control does its work safely and within the law. They cover the rules in the Medicines and Poisons (Pest Management Activities) Regulation 2021, Queensland work health and safety law, electrical safety law for roof spaces, and the Australian Standards for termite work.
# What signing means
When you sign an SOP you confirm that:
- you have read it and understand it
- you have had the chance to ask questions about it
- you will follow it every time the situation applies, without being reminded on each job
- you will tell the office straight away if you can't follow it on a particular job
Signing does not take the business's own safety duties away. Booma Pest Control will keep providing the training, equipment, products, labels, Safety Data Sheets and time you need to follow these procedures.
# If a procedure can't be followed
**Stop.** Don't take a short-cut. Ring the office on 1300 004 017, explain what is stopping you, and agree what to do next. It is always OK to leave a job and come back.
# Changes
SOPs are reviewed at least once a year, and whenever the law, a product label or the way we work changes. When an SOP changes you will be asked to read and sign the new version.`,
},
{
  key: "chemicals",
  title: "Pesticides: choosing, mixing and applying",
  ref: "SOP 01",
  body: `# Purpose
To use pesticides only as the law and the label allow, and to protect you, the customer, other people, pets and the environment.
# The law
- Only a licensed technician, or a trainee supervised by one, may carry out a pest management activity, and only for the activities on their licence.
- Use every product in line with its APVMA-approved label (or an APVMA permit). The label is a legal document.
- Queensland work health and safety law requires the business to keep a register of hazardous chemicals with the current Safety Data Sheet (SDS) for each, and to make it available to workers.
# Before you treat
1. Confirm the job, the pest and the area to be treated. Inspect first and treat only what the job needs.
2. Choose a product that is registered for that pest and that situation. If you're unsure, check the label or ring the office.
3. Read the label and SDS for any product you don't use every day, including the PPE, re-entry and withholding directions.
4. Check that pre-treatment advice has been given (SOP 02) and that the customer has prepared the property.
5. Keep people and pets out of the treatment area. Cover or remove food, food-preparation surfaces, fish tanks and pet bowls.
6. Check the weather for outdoor work. Don't spray in rain, strong wind or when rain is expected before the product dries, and never let spray drift off the property or into drains, creeks or ponds.
# Mixing
1. Mix only in a well-ventilated area, away from drains, and never at a customer's kitchen sink or laundry tub.
2. Wear the PPE the label requires (SOP 10).
3. Measure accurately with dedicated measures. Never guess, and never make a mix stronger than the label rate.
4. Mix only what you need for the job. Don't carry pre-mixed product longer than the label allows.
5. Any container you decant into must be strong, leak-proof, securely closed, labelled with the product name, active constituent and strength, and must never look like a food or drink container.
# Applying
1. Apply at the label rate, only to the areas that need it.
2. Keep the equipment in good working order. Check hoses, fittings and nozzles before use and fix leaks before starting.
3. Don't eat, drink or smoke while handling pesticides. Wash your hands and face before you do.
4. Tell the customer when people and pets can return to treated areas.
5. Record what you used on the report before you leave (SOP 03).`,
},
{
  key: "pretreatment",
  title: "Pre-treatment advice to customers",
  ref: "SOP 02",
  body: `# Purpose
Customers must know before a treatment starts what will happen and how to keep themselves safe.
# The law
Before starting a pest control activity for a customer, a licensed technician must give the customer a pre-treatment pest control advice. It can be given in person, by post or electronically. It must include:
- the business's contact details
- the date it is given
- a statement that the technician must not use a pesticide unless it is APVMA-approved for the activity
- the precautions to minimise exposure to the pesticide
- any warranties and any limitations
# How we do it
1. Booma sends the pre-service advice automatically when a job is booked. Before you start, check the job shows the advice was sent.
2. If it wasn't sent, or the customer says they didn't get it, give it on site before you start: send it from the job, or talk the customer through it and note that on the report.
3. Answer the customer's questions about preparation, sensitive people (pregnancy, asthma, allergies, chemical sensitivity), pets and fish.
4. If the customer or anyone at the property reports a sensitivity, adjust the treatment or ring the office before going ahead.
5. Don't start the treatment if the property hasn't been prepared in a way that lets you treat safely. Rebook instead.`,
},
{
  key: "records",
  title: "Service reports and chemical usage records",
  ref: "SOP 03",
  body: `# Purpose
Accurate records protect the customer, you and the business, and they are required by law.
# The law
- **Before leaving an occupied place** (or within 24 hours for an unoccupied one), the technician must give the customer post-treatment advice: contact details, licence number, each pesticide's marketed name and active constituent, where it was used, and when and for how long. It must be dated and signed.
- A usage record must be made **as soon as practicable and no later than 24 hours** after the activity: date, address and place, customer, licence number, product name, each active constituent with strength and amount, and the rate of application for timber pests.
- Records must be in English, kept tamper-evident and readily retrievable, and kept for **5 years**.
# How we do it
1. Complete the service report in Booma for every job, on site, before you leave. The submitted report is the post-treatment advice and the usage record.
2. Record every product used, the area, the amount and, for termite work, the rate.
3. Enter accurate start and finish times.
4. Sign the report yourself. Never sign for another technician, and never let anyone sign for you.
5. If something stops you finishing the report on site, finish it the same day and never later than 24 hours after the job.
6. Never change a submitted report to hide a mistake. Use Amend in Booma, which keeps the original and records why it was changed.
7. Don't keep separate paper records of jobs. If you must use paper because the app is down, write in ink and hand it to the office the same day so it is entered into Booma.`,
},
{
  key: "roofspace",
  title: "Entering roof spaces",
  ref: "SOP 04",
  body: `# Purpose
Roof spaces can kill: live electrical cables, heat, falls through the ceiling, asbestos and biological hazards.
# The law
- Since 1 January 2025, workers must not work in or enter the roof space of a house, townhouse, unit, shed, carport or garage unless the building's electrical installations are turned off (de-energised), so far as reasonably practicable.
- "Entering" includes putting your head through the manhole to look. There is no "just having a look" exception.
- Where power can't be fully turned off (for example, solar panels or overhead service cables that stay live), a written risk assessment and statement are needed before entry. The standard assessment below is ours, and you must follow it.
# Before going up
1. Ask the customer to turn the power off, or turn it off yourself at the main switch(es) with their permission. You do not need an electrician to switch off the main switch. Never remove fuses.
2. **Test it is off:** turn on a light or appliance before switching off, then check it has gone off.
3. Put a tag or note on the switchboard so nobody turns it back on, and tell someone at the property that you are going up and roughly how long you will be.
4. If the house has solar panels or a battery, turn off the solar and battery isolators as well as the main switch, following the labels at the switchboard and inverter. Assume solar cables in the roof may still be live: don't touch them, and keep your body clear of them.
5. If you can't turn the power off, the customer refuses, there is foil insulation, or something looks wrong (damaged cables, burn marks, a smell of burning), **don't go up.** Record it on the report as "Roof space not accessed" with the reason, and ring the office.
# Standard risk assessment for roof spaces (solar or live cables that can't be isolated)
- **Hazards:** electric shock from live solar or consumer cables and from conductive surfaces (metal battens, sarking, gutters); falls through the ceiling; heat stress; asbestos; dust, rodent droppings and other biological hazards; sharp objects.
- **Controls:** main switch off and tested; solar and battery isolators off where fitted; use a non-contact voltage tester on cables near your path; walk only on ceiling joists or boards; use a torch, not the house lights; long sleeves, gloves and a P2 mask; don't touch metal battens, cables or downlights; work in the cooler part of the day; stay no longer than needed; someone at the property knows you're up there.
- **Monitoring:** if anything changes (smell, sparks, tingling, feeling unwell), get out straight away and ring the office.
- **Keeping it:** this assessment applies to every roof entry where power can't be fully isolated. Note on the report that solar or live cables were present.
# Afterwards
Come down, tell the customer you're finished, remove your tag, and turn the power back on (or ask them to). Check that power is restored.`,
},
{
  key: "access",
  title: "Subfloors, tight spaces, ladders and heights",
  ref: "SOP 05",
  body: `# Purpose
To prevent falls, crush injuries, being trapped, and exposure in tight or enclosed spaces.
# The law
Queensland work health and safety law requires risks from falls, confined spaces and hazardous manual tasks to be eliminated or minimised so far as reasonably practicable. Any space that could have a hazardous atmosphere (for example a sealed tank or pit) is a confined space and needs a permit. We don't enter confined spaces.
# Subfloors and crawl spaces
1. Look before you go in: check for snakes, spiders, sharp objects, broken glass, sewage, water, live cables and loose or damaged structures.
2. Don't enter a space where you can't turn around or get out easily, or where the air smells stale, of gas or of sewage. Record "restricted access" on the report instead.
3. Wear overalls, gloves and a P2 mask. Use a good torch.
4. Tell someone at the property that you're going under, and roughly how long you'll be.
5. Never apply pesticide by spray in a subfloor without the PPE and ventilation the label requires.
# Ladders and heights
1. Use a ladder rated for industrial use, in good condition, on firm level ground, at the correct angle, extending 1 metre above the landing.
2. Keep three points of contact. Don't carry spray equipment up a ladder in your hands. Use a tool belt or have it handed up.
3. Don't walk on roofs. If a job needs roof access, ring the office.
4. Don't use ladders near overhead power lines.
# Hazardous manual tasks
Don't lift drums, rods or equipment that are too heavy. Use a trolley or get help, and keep loads close to your body.`,
},
{
  key: "vehicles",
  title: "Vehicles, storage and security of pesticides",
  ref: "SOP 06",
  body: `# Purpose
To keep pesticides secure, contained and out of the wrong hands, and to keep the vehicle legal and safe.
# The law
- Pesticides in vehicles must be packed to prevent damage and leaks, and secured against unauthorised access.
- Pest management vehicles must contain any leak (floor and walls), ventilate or separate gas cylinders, lock, and display the business's contact details and the words "pest management vehicle".
- Storage at the business or a technician's home must be lockable, impervious, ventilated, protected from the weather, and separate from where people live.
# How we do it
1. Keep pesticides in the locked, sealed storage section of the vehicle, never in the cabin.
2. Lock the vehicle and storage every time you leave it, even for a minute.
3. Secure containers upright so they can't tip, slide or leak. Keep lids tight.
4. Carry only the products and quantities you need for the day.
5. Carry the spill kit, a first aid kit, clean water, soap and spare PPE at all times.
6. Check the vehicle signage is in place and readable. Tell the office if it is damaged.
7. At home, keep the vehicle locked and parked off the street where possible. Never take pesticides into your house.
8. Tell the office straight away if any product is lost, stolen or damaged, or the vehicle is broken into.
9. Don't leave pesticides in a hot vehicle longer than needed. Check the label for storage temperatures.`,
},
{
  key: "spills",
  title: "Spills, leaks, cleaning and container disposal",
  ref: "SOP 07",
  body: `# Purpose
To contain and clean up any pesticide leak quickly and dispose of chemicals and containers lawfully.
# The law
- If a pesticide leaks or escapes, take all reasonable steps to stop it, and clean it up or contain it and dispose of it lawfully.
- Empty containers must be triple-rinsed (or pressure-rinsed) and made unusable, or otherwise disposed of lawfully. Fumigant cylinders go back to the supplier.
- Never let pesticides reach stormwater drains, creeks, ponds or gardens where they don't belong.
# If there's a spill
1. Keep people and pets away. Put on gloves and other PPE from the spill kit.
2. Stop the source: stand the container up, close the valve, plug the leak.
3. Contain it with absorbent from the spill kit. Block drains with the drain cover.
4. Absorb, sweep up, and put the waste in a sealed, labelled bag or container to take back to the depot. Never hose it into a drain.
5. If the spill is at a customer's property, tell the customer.
6. Ring the office. A spill at a home or public place may be a notifiable incident (SOP 08).
7. Restock the spill kit before your next job.
# Rinsing and disposal
1. Triple-rinse empty containers as you use them and add the rinse water to the spray tank to use on the job.
2. Puncture or crush rinsed containers so they can't be reused, and bring them back to the depot for drumMUSTER or approved disposal.
3. Never burn or bury containers, and never put pesticide or rinse water into a customer's bin, sink, toilet or drain.
4. Clean equipment where the wash water can be contained, never over a drain or near water.`,
},
{
  key: "incidents",
  title: "Incidents, exposure and first aid",
  ref: "SOP 08",
  body: `# Purpose
To get help fast, report incidents correctly, and learn from them.
# The law
- **Pesticide incidents:** an incident during pest management work involving exposure to, or a spill or release of, a pesticide or fumigant that is likely to need medical treatment (for example a member of the public exposed during treatment, or a spill at a home) must be reported to Queensland Health as soon as practicable and **no later than 1 business day**, with written notice within 7 days if first reported by phone. The business keeps a record.
- **Work health and safety incidents:** a death, serious injury or illness, or a dangerous incident must be reported to Workplace Health and Safety Queensland **immediately** (1300 362 128), and the site left undisturbed until an inspector says otherwise (except to help someone or make it safe).
# If someone is exposed or hurt
1. Make the area safe and stop further exposure.
2. Give first aid as the product label and SDS say. For chemicals on skin or eyes: remove contaminated clothing and flush with plenty of clean water (eyes for at least 15 minutes).
3. Call **000** for anything serious. For poisoning advice call the **Poisons Information Centre on 13 11 26**. Take the label or SDS with you to hospital.
4. Ring the office as soon as you can. The office will make the notifications above. If you can't reach the office, make them yourself.
# Report everything
Tell the office the same day about every incident, near miss, customer complaint about a reaction or smell, product failure, damaged or mislabelled product, vehicle accident, and anything that hurt or nearly hurt someone. We use near misses to fix problems before someone gets hurt. Nobody will be in trouble for reporting.`,
},
{
  key: "termites",
  title: "Termite inspections and treatments",
  ref: "SOP 09",
  body: `# Purpose
To inspect and treat for termites to the Australian Standards, within our licences, and to report accurately.
# The law and standards
- Termite inspections, reports and advice about termite management systems, and installing systems in new building work, require a QBCC termite management licence, as well as a pest management licence for chemical work.
- Timber pest inspections follow AS 4349.3. Termite management in existing buildings follows AS 3660.2, and in new building work AS 3660.1.
- A termite management certificate (AS 3660 series) can serve as the chemical usage record.
# Inspections
1. Only carry out the inspections your licences cover.
2. Follow the inspection report in Booma, covering every area the standard requires, and record any area that couldn't be inspected and why (hindered, restricted or high-risk).
3. Roof spaces: follow SOP 04. Subfloors: follow SOP 05.
4. Record what you actually saw. Don't guess, don't copy findings from an earlier report, and use photos.
5. Recommend the next inspection interval and any work needed, as the report sets out.
# Treatments
1. Confirm the termite type, the system to be installed and the product before starting.
2. Locate services (water, gas, power, stormwater and sewer) before drilling or trenching. Get Before You Dig Australia (BYDA) plans before trenching.
3. Apply products at the label rate, to the volume and depth set by the label and the standard. Record the volumes, areas, and holes or metres treated.
4. Fit the durable notice in the meter box and complete the certificate in Booma.
5. Pre-construction and Form 43 work: follow the builder's site rules, carry your General Construction Induction (white card), and complete the Form 43 and certificate on the day.`,
},
{
  key: "ppe",
  title: "Personal protective equipment and hygiene",
  ref: "SOP 10",
  body: `# Purpose
To protect your skin, eyes and lungs from pesticides and other hazards.
# The law
The business must provide suitable PPE, and workers must use it as instructed. The product label and SDS set the minimum PPE for each product.
# How we do it
1. Wear the PPE the label requires every time: as a minimum, chemical-resistant gloves and eye protection when mixing; and overalls or long sleeves, enclosed shoes, gloves and a P2 mask when working in roof spaces and subfloors.
2. Respirators must fit: be clean-shaven where the seal touches your face, do a fit check every time you put one on, and replace cartridges as the maker says or sooner if you can smell the product.
3. Check PPE before use. Replace damaged gloves, cracked glasses or worn masks. Ask the office for new PPE whenever you need it.
4. Wash gloves before you take them off. Wash hands and face before eating, drinking, smoking or using the toilet.
5. Keep work clothes separate from family washing, wash them daily, and never take contaminated clothing into the house.
6. Shower at the end of the day.
7. Tell the office if any PPE makes it hard to work safely so we can find a better option.`,
},
{
  key: "wellbeing",
  title: "Heat, fatigue, working alone and driving",
  ref: "SOP 11",
  body: `# Purpose
To keep you safe and well during the working day.
# Heat
1. Do roof-space and outdoor work in the cooler part of the day where possible.
2. Drink water regularly. Carry at least 2 litres in the vehicle.
3. Take breaks in shade or air-conditioning. Limit time in hot roof spaces.
4. Know the signs of heat stress: headache, dizziness, nausea, confusion, heavy sweating or no sweating. Stop work, cool down and get help. Heat stroke is an emergency: call 000.
# Working alone
1. Keep Booma's job steps up to date (On my way, Arrived, Finished) so the office knows where you are.
2. Keep your phone charged and with you, including in roof spaces and subfloors.
3. Leave any property where you feel unsafe (an aggressive person, dog or situation) and ring the office.
# Fatigue
Don't work if you're too tired to work safely. Tell the office if the run is too long or you've had little sleep.
# Driving
1. Obey road rules. Don't use your phone while driving: pull over to read jobs, call or text. Booma's text buttons are for when you've stopped.
2. Enter the odometer at Start day and End day for the logbook.
3. Do a quick walk-around before driving: tyres, lights, load secure, storage locked.
4. Never drive affected by alcohol, drugs or medication that causes drowsiness.`,
},
{
  key: "licences",
  title: "Licences, training and supervising trainees",
  ref: "SOP 12",
  body: `# Purpose
To make sure everyone is licensed and competent for the work they do, and that trainees are properly supervised.
# The law
- A licensed technician must keep meeting the competency requirements for the activities on their licence, and must tell Queensland Health as soon as practicable about changes to their address, contact details, employer, storage location or health matters affecting their licence.
- A trainee may only carry out pest management work under a licensed technician's supervision:
    - **direct supervision:** the trainee is within the supervisor's sight and hearing; or
    - **indirect supervision:** only when the supervisor is reasonably satisfied the trainee is competent and safety won't be endangered, the supervisor is on the same site and can be reached by phone or radio.
- The supervisor must give directions, demonstrations, training and monitoring, take reasonable steps to make sure the trainee follows the law, and step in if there's an emergency or the trainee does something wrong.
- Each time a trainee works, the trainee must record the date, a description of the work, the supervisor's name and the business's details, as well as the usage record.
# How we do it
1. Give the office a copy of every licence (pest management, QBCC, fumigation, driver's licence) and every renewal. Don't wait for it to expire.
2. Tell the office straight away if a licence is suspended, has conditions added, or you can no longer meet its requirements.
3. Only do the work your licence and training cover. Ask the office for training before doing anything new.
4. Supervisors: follow the rules above. Trainees: don't work without your supervisor's agreement, and give the office your trainee record (date, work done, supervisor) at the end of each day.`,
},
{
  key: "conduct",
  title: "Conduct, customer property and privacy",
  ref: "SOP 13",
  body: `# Purpose
To represent Booma Pest Control well and protect customers and their information.
# How we do it
1. Arrive in uniform, on time, and let customers know if you're running late (Booma's Running late text).
2. Introduce yourself and explain what you're going to do before you start.
3. Treat the property with care: shoe covers or remove shoes where the customer asks, put furniture back, and leave the place as clean as you found it.
4. Don't enter areas of the house that aren't part of the job. Don't use the customer's toilet, kitchen or phone without asking.
5. If you damage anything, tell the customer and the office straight away.
6. Never accept cash payment off the books, never do private jobs for Booma's customers, and never recommend another business's services for personal benefit.
7. **Privacy:** customer details in Booma are confidential. Only use them for the job. Don't share, copy, screenshot or post customer details, addresses or photos of their property. Don't photograph people. Keep your phone locked.
8. Be respectful to customers, the public and your workmates. Bullying, harassment and discrimination are not tolerated.
9. Social media: don't post about customers, jobs or the business without the office's approval.`,
},
{
  key: "sensitive",
  title: "Schools, childcare, aged care, hospitals and food or livestock facilities",
  ref: "SOP 14",
  body: `# Purpose
Pest control at places with vulnerable people, food processing or intensive livestock needs extra planning.
# The law
- **Sensitive places:** buildings used for aged care, childcare, schooling or as a hospital, and their adjacent land used for the same purposes.
- **High-risk places:** intensive or high-density livestock farming, and large-scale manufacturing, processing or storage of food for wholesale.
- Before starting urban pest control (not timber pests) at these places, an **activity risk management plan (ARMP)** must be prepared and signed by a technician with the right competency. The work must be carried out in line with the plan, so far as reasonably practicable. A technician without that competency must be supervised by one who has it.
- The ARMP must include: the technician's name and licence number; the preparer's details and licence number if different; the customer's and the access controller's contact details; access procedures; the day and time; the address and the part of the place treated; estimated completion time; the pests and the reason; each pesticide's type, concentration, name and active constituent and how it is used; special considerations; hazards and risks; control measures; and everyone's roles. The preparer must sign it, stating all these matters were considered.
# How we do it
1. The office tells you which customers are sensitive or high-risk places and gives you the ARMP with the job. Don't start work at one of these places without a current, signed ARMP for the job.
2. Read the ARMP before you start and follow it. If the site is different from the plan (people present who shouldn't be, areas not prepared), stop and ring the office.
3. Plan treatments for when the place is empty (after hours, holidays) wherever possible, and use the least hazardous effective method (baits, gels, traps, physical controls before sprays).
4. Never apply pesticide where children, residents or patients can touch or breathe it, or on food-contact surfaces.
5. Give the site contact the post-treatment advice, with re-entry times, before you leave.`,
},
{
  key: "fumigation",
  title: "Fumigation",
  ref: "SOP 15",
  body: `# Purpose
Fumigants can kill. Fumigation is done only by technicians licensed for it, and only to these steps.
# The law (summary)
- An **ARMP** is required before any fumigation: technician and preparer details, customer and site-access contacts, access, day and time, site address, exposure area, water and power available, how the fumigant is introduced, how the space is ventilated, how access is restricted, how safe re-entry is confirmed, estimated completion, reason, pests, fumigant details and method, special considerations, hazards, risks and controls, roles, and **emergency procedures**. It must be signed.
- A dated, signed **fumigation notice** must be given to the customer or site owner/occupier before starting: contact details, licence number, fumigant, site and exposure area, when the fumigant goes in, estimated exposure period, and precautions.
- Inspect the space and surrounding area first: identify the risk area, check nobody is inside, and remove ignition sources and food. Seal openings.
- **Barricades** around the whole exposure area for the whole exposure period, with **warning signs**: white background, contact details, and the words DANGER, KEEP OUT, FUMIGATION IN PROGRESS in red capitals at least 50 mm high, followed by "with" and the fumigant's name.
- **A second person**, over 17, must be physically present and briefed on how to help.
- Leak-test during introduction and retention. Stop and seal any unsafe leak.
- Release and ventilate safely, then confirm by testing that the area is safe before anyone re-enters.
- A dated, signed **clearance certificate** goes to the customer, with a copy kept.
- No smoking near an active fumigation.
# How we do it
1. Only technicians whose licence covers fumigation, and the specific fumigant, may fumigate.
2. Prepare the ARMP and fumigation notice before the day. The office keeps copies.
3. Carry calibrated gas detection equipment, the correct respirator and the emergency equipment set out in the ARMP.
4. Follow the label, the ARMP and every step above. If any step can't be done, don't start.
5. Return empty fumigant cylinders to the supplier.`,
},
];
