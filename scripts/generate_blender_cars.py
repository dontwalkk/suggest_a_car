import bpy
import bmesh
import math
import os
from mathutils import Vector

def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    if not bpy.data.collections:
        col = bpy.data.collections.new("Collection")
        bpy.context.scene.collection.children.link(col)

def create_mat(name, color=(0.8, 0.1, 0.1, 1.0), metallic=0.75, roughness=0.2, emission=(0, 0, 0, 1)):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs['Base Color'].default_value = color
        bsdf.inputs['Metallic'].default_value = metallic
        bsdf.inputs['Roughness'].default_value = roughness
        if 'Emission Color' in bsdf.inputs:
            bsdf.inputs['Emission Color'].default_value = emission
        elif 'Emission' in bsdf.inputs:
            bsdf.inputs['Emission'].default_value = emission
    return mat

def set_smooth(obj):
    if obj.type == 'MESH':
        for poly in obj.data.polygons:
            poly.use_smooth = True

def create_sculpted_loft(name, stations, mat, parent_root):
    """
    Create a symmetric sculpted 3D mesh from longitudinal stations:
    stations = list of (y, half_width_bottom, half_width_top, z_bottom, z_top, crown_lift)
    Note: Blender -Y maps to Three.js +Z (front of car).
    """
    mesh = bpy.data.meshes.new(name)
    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = parent_root
    obj.data.materials.append(mat)

    bm = bmesh.new()
    rings = []
    for (y, wb, wt, zb, zt, lift) in stations:
        # 6-point cross-section per station (bottom-left, mid-left, top-left, top-center, top-right, mid-right, bottom-right)
        zm = zb + (zt - zb) * 0.58
        wm = max(wb, wt) * 1.03
        pts = [
            Vector((-wb, y, zb)),
            Vector((-wm, y, zm)),
            Vector((-wt, y, zt)),
            Vector((0.0, y, zt + lift)),
            Vector((wt, y, zt)),
            Vector((wm, y, zm)),
            Vector((wb, y, zb)),
        ]
        ring = [bm.verts.new(p) for p in pts]
        rings.append(ring)

    n = len(rings[0])
    for i in range(len(rings) - 1):
        r0 = rings[i]
        r1 = rings[i + 1]
        for j in range(n):
            jn = (j + 1) % n
            bm.faces.new((r0[j], r0[jn], r1[jn], r1[j]))

    # Cap front & rear
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(mesh)
    bm.free()

    # Subtle bevel for crisp automotive creases
    bev = obj.modifiers.new(name="Bevel", type='BEVEL')
    bev.width = 0.025
    bev.segments = 2
    bev.limit_method = 'ANGLE'
    bev.angle_limit = math.radians(32)

    set_smooth(obj)
    return obj

def create_wheel(parent_root, name, x, y, z, radius=0.35, width=0.28, spokes=7, tire_mat=None, rim_mat=None, caliper_mat=None, disc_mat=None):
    wheel_obj = bpy.data.objects.new(name, None)
    wheel_obj.location = (x, y, z)
    bpy.context.scene.collection.objects.link(wheel_obj)
    wheel_obj.parent = parent_root

    # Tire with slight bevel
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=32, radius=radius, depth=width,
        rotation=(0, math.pi / 2, 0),
        location=(x, y, z)
    )
    tire = bpy.context.active_object
    tire.name = f"{name}_Tire"
    tire.data.materials.append(tire_mat)
    bev = tire.modifiers.new(name="TireBevel", type='BEVEL')
    bev.width = 0.035
    bev.segments = 2
    set_smooth(tire)
    tire.parent = wheel_obj
    tire.matrix_parent_inverse = wheel_obj.matrix_world.inverted()

    # Outer Rim Barrel
    rim_r = radius * 0.68
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=28, radius=rim_r, depth=width * 0.88,
        rotation=(0, math.pi / 2, 0),
        location=(x, y, z)
    )
    rim = bpy.context.active_object
    rim.name = f"{name}_Rim"
    rim.data.materials.append(rim_mat)
    set_smooth(rim)
    rim.parent = wheel_obj
    rim.matrix_parent_inverse = wheel_obj.matrix_world.inverted()

    # Brake Disc
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=24, radius=rim_r * 0.78, depth=0.04,
        rotation=(0, math.pi / 2, 0),
        location=(x, y, z)
    )
    disc = bpy.context.active_object
    disc.name = f"{name}_BrakeDisc"
    disc.data.materials.append(disc_mat)
    disc.parent = wheel_obj
    disc.matrix_parent_inverse = wheel_obj.matrix_world.inverted()

    # Sport Brake Caliper
    side_sign = -1 if x < 0 else 1
    bpy.ops.mesh.primitive_cube_add(
        size=1.0,
        scale=(0.08, 0.14, 0.10),
        location=(x + side_sign * 0.02, y + rim_r * 0.45, z + rim_r * 0.35)
    )
    caliper = bpy.context.active_object
    caliper.name = f"{name}_Caliper"
    caliper.data.materials.append(caliper_mat)
    caliper.parent = wheel_obj
    caliper.matrix_parent_inverse = wheel_obj.matrix_world.inverted()

    # Multi-Spokes
    for i in range(spokes):
        angle = (i / spokes) * math.pi
        bpy.ops.mesh.primitive_cube_add(
            size=1.0,
            scale=(width + 0.015, rim_r * 1.88, 0.036),
            rotation=(angle, 0, 0),
            location=(x, y, z)
        )
        spoke = bpy.context.active_object
        spoke.name = f"{name}_Spoke_{i}"
        spoke.data.materials.append(rim_mat)
        spoke.parent = wheel_obj
        spoke.matrix_parent_inverse = wheel_obj.matrix_world.inverted()

    # Center Cap
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=18, radius=rim_r * 0.24, depth=width + 0.024,
        rotation=(0, math.pi / 2, 0),
        location=(x, y, z)
    )
    cap = bpy.context.active_object
    cap.name = f"{name}_CenterCap"
    cap.data.materials.append(rim_mat)
    cap.parent = wheel_obj
    cap.matrix_parent_inverse = wheel_obj.matrix_world.inverted()

    return wheel_obj

def build_car(car_type, output_path):
    clear_scene()

    paint_map = {
        'porsche-911': ((0.95, 0.80, 0.04, 1.0), 0.8, 0.18),
        'chevrolet-corvette': ((0.92, 0.08, 0.10, 1.0), 0.82, 0.18),
        'ford-mustang-gt': ((0.06, 0.34, 0.90, 1.0), 0.82, 0.18),
        'toyota-gr-supra': ((0.95, 0.25, 0.05, 1.0), 0.82, 0.18),
        'mazda-mx-5-miata': ((0.85, 0.08, 0.16, 1.0), 0.80, 0.18),
        'bmw-3-series': ((0.14, 0.20, 0.32, 1.0), 0.85, 0.20),
        'tesla-model-3': ((0.94, 0.96, 0.99, 1.0), 0.45, 0.16),
        'jeep-wrangler': ((0.20, 0.52, 0.20, 1.0), 0.30, 0.38),
        'ford-f-150': ((0.12, 0.15, 0.20, 1.0), 0.72, 0.22),
        'toyota-camry': ((0.78, 0.82, 0.86, 1.0), 0.78, 0.20),
        'apex-hatch': ((0.02, 0.78, 0.90, 1.0), 0.75, 0.18),
    }
    paint_color, metallic, roughness = paint_map.get(car_type, ((0.85, 0.12, 0.12, 1.0), 0.8, 0.2))

    paint_mat = create_mat("Body_Paint", color=paint_color, metallic=metallic, roughness=roughness)
    trim_mat = create_mat("Dark_Trim", color=(0.04, 0.05, 0.06, 1.0), metallic=0.25, roughness=0.55)
    chrome_mat = create_mat("Chrome", color=(0.94, 0.96, 0.98, 1.0), metallic=0.98, roughness=0.06)
    glass_mat = create_mat("Glass", color=(0.06, 0.10, 0.16, 1.0), metallic=0.9, roughness=0.06)
    head_mat = create_mat("Headlights_LED", color=(0.98, 0.99, 1.0, 1.0), metallic=0.1, roughness=0.1, emission=(1.8, 2.0, 2.2, 1.0))
    tail_mat = create_mat("Taillights_LED", color=(1.0, 0.05, 0.08, 1.0), metallic=0.1, roughness=0.1, emission=(2.4, 0.1, 0.15, 1.0))
    tire_mat = create_mat("Tire_Rubber", color=(0.04, 0.04, 0.05, 1.0), metallic=0.0, roughness=0.88)
    rim_mat = create_mat("Rim_Alloy", color=(0.86, 0.88, 0.92, 1.0), metallic=0.90, roughness=0.16)
    caliper_mat = create_mat("Brake_Caliper", color=(0.90, 0.08, 0.12, 1.0), metallic=0.5, roughness=0.3)
    disc_mat = create_mat("Brake_Disc", color=(0.55, 0.58, 0.62, 1.0), metallic=0.85, roughness=0.35)

    root = bpy.data.objects.new("Vehicle_Root", None)
    bpy.context.scene.collection.objects.link(root)

    is_sports = car_type in ['chevrolet-corvette', 'porsche-911', 'ford-mustang-gt', 'toyota-gr-supra', 'mazda-mx-5-miata']
    is_truck = car_type in ['ford-f-150']
    is_jeep = car_type == 'jeep-wrangler'
    is_tesla = car_type == 'tesla-model-3'
    is_hatch = car_type == 'apex-hatch'

    length = 5.4 if is_truck else 4.2 if is_jeep else 4.1 if car_type == 'mazda-mx-5-miata' else 4.55 if is_sports else 4.75
    width = 2.08 if is_truck else 1.96 if is_sports else 1.88
    height = 1.92 if is_truck else 1.82 if is_jeep else 1.24 if is_sports else 1.42
    wheelbase = 3.55 if is_truck else 2.58 if is_jeep else 2.68 if is_sports else 2.80
    clearance = 0.50 if (is_truck or is_jeep) else 0.20 if is_sports else 0.28
    waist_z = clearance + (0.56 if is_sports else 0.72 if is_truck else 0.64)

    hw = width / 2
    hl = length / 2

    # 1. Sculpted Lower Body Loft (Front -Y to Rear +Y)
    if is_sports:
        body_stations = [
            (-hl,        hw * 0.76, hw * 0.72, clearance + 0.04, waist_z - 0.18, 0.02), # Front nose
            (-hl * 0.75, hw * 0.96, hw * 0.92, clearance,        waist_z - 0.04, 0.05), # Front fender
            (-hl * 0.32, hw * 0.98, hw * 0.95, clearance,        waist_z + 0.02, 0.06), # Windshield cowl
            (0.0,        hw * 0.96, hw * 0.94, clearance,        waist_z + 0.02, 0.04), # Doors
            (hl * 0.45,  hw * 1.02, hw * 0.98, clearance,        waist_z + 0.06, 0.05), # Rear haunches
            (hl * 0.85,  hw * 0.96, hw * 0.92, clearance + 0.03, waist_z + 0.04, 0.03), # Rear quarter
            (hl,         hw * 0.84, hw * 0.80, clearance + 0.10, waist_z,        0.02), # Rear fascia
        ]
    elif is_truck:
        body_stations = [
            (-hl,        hw * 0.92, hw * 0.88, clearance + 0.06, waist_z - 0.06, 0.02),
            (-hl * 0.72, hw * 0.98, hw * 0.95, clearance,        waist_z + 0.04, 0.04),
            (-hl * 0.25, hw * 0.99, hw * 0.96, clearance,        waist_z + 0.06, 0.04),
            (hl * 0.15,  hw * 0.99, hw * 0.96, clearance,        waist_z + 0.06, 0.03),
            (hl * 0.20,  hw * 0.98, hw * 0.95, clearance,        waist_z + 0.04, 0.00),
            (hl,         hw * 0.96, hw * 0.94, clearance + 0.08, waist_z + 0.04, 0.00),
        ]
    elif is_jeep:
        body_stations = [
            (-hl,        hw * 0.84, hw * 0.80, clearance + 0.08, waist_z - 0.04, 0.02),
            (-hl * 0.65, hw * 0.96, hw * 0.92, clearance,        waist_z + 0.02, 0.03),
            (-hl * 0.25, hw * 0.98, hw * 0.95, clearance,        waist_z + 0.04, 0.02),
            (hl * 0.85,  hw * 0.98, hw * 0.95, clearance,        waist_z + 0.04, 0.02),
            (hl,         hw * 0.94, hw * 0.92, clearance + 0.06, waist_z + 0.02, 0.01),
        ]
    else:
        # Sleek Sedan / Hatchback
        body_stations = [
            (-hl,        hw * 0.82, hw * 0.76, clearance + 0.05, waist_z - 0.14, 0.02),
            (-hl * 0.72, hw * 0.96, hw * 0.92, clearance,        waist_z - 0.02, 0.04),
            (-hl * 0.30, hw * 0.98, hw * 0.94, clearance,        waist_z + 0.03, 0.04),
            (hl * 0.40,  hw * 0.98, hw * 0.94, clearance,        waist_z + 0.04, 0.04),
            (hl * 0.85,  hw * 0.94, hw * 0.90, clearance + 0.03, waist_z + 0.03, 0.03),
            (hl,         hw * 0.86, hw * 0.82, clearance + 0.08, waist_z,        0.02),
        ]

    create_sculpted_loft("Body", body_stations, paint_mat, root)

    # 2. Sculpted Cabin Greenhouse (Glass + Roof)
    roof_z = clearance + height * 0.94
    if is_truck:
        cab_stations = [
            (-hl * 0.30, hw * 0.86, hw * 0.76, waist_z, waist_z + 0.06, 0.02),
            (-hl * 0.14, hw * 0.86, hw * 0.74, waist_z, roof_z,         0.04),
            (hl * 0.14,  hw * 0.86, hw * 0.74, waist_z, roof_z,         0.04),
            (hl * 0.18,  hw * 0.86, hw * 0.76, waist_z, waist_z + 0.06, 0.02),
        ]
    elif is_jeep:
        cab_stations = [
            (-hl * 0.25, hw * 0.84, hw * 0.78, waist_z, waist_z + 0.06, 0.01),
            (-hl * 0.15, hw * 0.84, hw * 0.76, waist_z, roof_z,         0.02),
            (hl * 0.82,  hw * 0.84, hw * 0.76, waist_z, roof_z,         0.02),
            (hl * 0.92,  hw * 0.84, hw * 0.78, waist_z, waist_z + 0.04, 0.01),
        ]
    elif is_hatch:
        cab_stations = [
            (-hl * 0.34, hw * 0.84, hw * 0.74, waist_z, waist_z + 0.04, 0.02),
            (-hl * 0.08, hw * 0.82, hw * 0.68, waist_z, roof_z,         0.05),
            (hl * 0.56,  hw * 0.82, hw * 0.68, waist_z, roof_z - 0.03,  0.04),
            (hl * 0.88,  hw * 0.82, hw * 0.74, waist_z, waist_z + 0.06, 0.02),
        ]
    elif is_sports:
        cab_stations = [
            (-hl * 0.30, hw * 0.80, hw * 0.70, waist_z, waist_z + 0.03, 0.02),
            (-hl * 0.02, hw * 0.78, hw * 0.64, waist_z, roof_z,         0.05),
            (hl * 0.32,  hw * 0.78, hw * 0.64, waist_z, roof_z - 0.02,  0.04),
            (hl * 0.76,  hw * 0.78, hw * 0.68, waist_z, waist_z + 0.04, 0.02),
        ]
    else:
        cab_stations = [
            (-hl * 0.34, hw * 0.84, hw * 0.72, waist_z, waist_z + 0.04, 0.02),
            (-hl * 0.06, hw * 0.82, hw * 0.68, waist_z, roof_z,         0.05),
            (hl * 0.36,  hw * 0.82, hw * 0.68, waist_z, roof_z - 0.02,  0.04),
            (hl * 0.74,  hw * 0.82, hw * 0.72, waist_z, waist_z + 0.05, 0.02),
        ]

    create_sculpted_loft("Cabin_Glass", cab_stations, glass_mat, root)

    # Painted Roof Panel (or Panoramic Glass for Tesla)
    roof_mat = glass_mat if is_tesla else paint_mat
    roof_y0 = cab_stations[1][1] * 0.92 if False else cab_stations[1][0]
    roof_y1 = cab_stations[2][0]
    roof_cy = (roof_y0 + roof_y1) / 2
    roof_len = abs(roof_y1 - roof_y0)
    bpy.ops.mesh.primitive_cube_add(
        size=1.0,
        scale=(width * 0.64, roof_len, 0.045),
        location=(0, roof_cy, roof_z + 0.035)
    )
    roof = bpy.context.active_object
    roof.name = "Body_Roof"
    roof.data.materials.append(roof_mat)
    roof.parent = root

    # 3. Side Mirrors
    mirror_y = cab_stations[0][0] + 0.25
    for side in [-1, 1]:
        bpy.ops.mesh.primitive_cube_add(
            size=1.0,
            scale=(0.18, 0.14, 0.09),
            location=(side * (hw * 0.95), mirror_y, waist_z + 0.06),
            rotation=(0, 0, side * -0.15)
        )
        mir = bpy.context.active_object
        mir.name = f"Body_Mirror_{side}"
        mir.data.materials.append(paint_mat)
        mir.parent = root

    # 4. Front Splitter / Lower Grille & Rear Diffuser
    bpy.ops.mesh.primitive_cube_add(
        size=1.0,
        scale=(width * 0.84, 0.14, 0.14),
        location=(0, -hl - 0.01, clearance + 0.14)
    )
    front_grille = bpy.context.active_object
    front_grille.name = "Front_Grille"
    front_grille.data.materials.append(chrome_mat if is_truck else trim_mat)
    front_grille.parent = root

    bpy.ops.mesh.primitive_cube_add(
        size=1.0,
        scale=(width * 0.82, 0.14, 0.12),
        location=(0, hl + 0.01, clearance + 0.12)
    )
    diffuser = bpy.context.active_object
    diffuser.name = "Rear_Diffuser"
    diffuser.data.materials.append(trim_mat)
    diffuser.parent = root

    # 5. Model-Specific Signature Details
    if car_type in ['chevrolet-corvette', 'toyota-gr-supra', 'porsche-911']:
        # Front Carbon Splitter
        bpy.ops.mesh.primitive_cube_add(
            size=1.0,
            scale=(width * 0.94, 0.26, 0.04),
            location=(0, -hl - 0.06, clearance + 0.05)
        )
        sp = bpy.context.active_object
        sp.name = "Aero_Splitter"
        sp.data.materials.append(trim_mat)
        sp.parent = root

    if car_type in ['chevrolet-corvette', 'toyota-gr-supra', 'apex-hatch']:
        # Rear GT/Ducktail Wing
        wing_z = roof_z + 0.05 if is_hatch else waist_z + 0.18
        wing_y = hl * 0.80 if is_hatch else hl * 0.90
        bpy.ops.mesh.primitive_cube_add(
            size=1.0,
            scale=(width * 0.90, 0.26, 0.045),
            location=(0, wing_y, wing_z),
            rotation=(0.12, 0, 0)
        )
        wing = bpy.context.active_object
        wing.name = "Spoiler"
        wing.data.materials.append(trim_mat if is_sports else paint_mat)
        wing.parent = root
        for side in [-1, 1]:
            bpy.ops.mesh.primitive_cube_add(
                size=1.0,
                scale=(0.04, 0.14, 0.16),
                location=(side * width * 0.26, wing_y + 0.02, wing_z - 0.08)
            )
            st = bpy.context.active_object
            st.name = f"Spoiler_Strut_{side}"
            st.data.materials.append(trim_mat)
            st.parent = root

    if car_type == 'porsche-911':
        bpy.ops.mesh.primitive_cube_add(
            size=1.0,
            scale=(width * 0.80, 0.24, 0.14),
            location=(0, hl * 0.88, waist_z + 0.10),
            rotation=(0.24, 0, 0)
        )
        duck = bpy.context.active_object
        duck.name = "Spoiler"
        duck.data.materials.append(paint_mat)
        duck.parent = root

    if car_type == 'jeep-wrangler':
        for i in range(-3, 4):
            bpy.ops.mesh.primitive_cube_add(
                size=1.0,
                scale=(0.045, 0.08, 0.34),
                location=(i * 0.16, -hl - 0.02, waist_z - 0.22)
            )
            slot = bpy.context.active_object
            slot.name = f"Jeep_Slot_{i}"
            slot.data.materials.append(chrome_mat)
            slot.parent = root
        bpy.ops.mesh.primitive_cylinder_add(
            vertices=24, radius=0.44, depth=0.26,
            location=(0, hl + 0.14, waist_z - 0.05),
            rotation=(math.pi / 2, 0, 0)
        )
        spare = bpy.context.active_object
        spare.name = "Jeep_SpareTire"
        spare.data.materials.append(tire_mat)
        spare.parent = root

    if car_type == 'ford-f-150':
        bpy.ops.mesh.primitive_cube_add(
            size=1.0,
            scale=(width * 0.88, hl * 0.72, 0.04),
            location=(0, hl * 0.58, waist_z + 0.02)
        )
        bed_liner = bpy.context.active_object
        bed_liner.name = "Truck_BedLiner"
        bed_liner.data.materials.append(trim_mat)
        bed_liner.parent = root

    # 6. Exhaust Pipes (non-EV)
    if not is_tesla:
        offsets = [-0.18, -0.06, 0.06, 0.18] if car_type == 'chevrolet-corvette' else [-width * 0.32, width * 0.32]
        for idx, ex in enumerate(offsets):
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=16, radius=0.055, depth=0.16,
                location=(ex, hl + 0.04, clearance + 0.10),
                rotation=(math.pi / 2, 0, 0)
            )
            pipe = bpy.context.active_object
            pipe.name = f"Exhaust_{idx}"
            pipe.data.materials.append(chrome_mat)
            pipe.parent = root

    # 7. Headlights & Taillights
    hl_z = waist_z - (0.14 if is_sports else 0.12)
    hl_y = -hl - 0.02
    tl_y = hl + 0.02

    for side in [-1, 1]:
        if is_jeep or car_type == 'porsche-911':
            bpy.ops.mesh.primitive_cylinder_add(
                vertices=18, radius=0.13, depth=0.08,
                location=(side * width * 0.34, hl_y + 0.02, hl_z),
                rotation=(math.pi / 2, 0, 0)
            )
        else:
            bpy.ops.mesh.primitive_cube_add(
                size=1.0,
                scale=(0.34 if is_sports else 0.30, 0.08, 0.09 if is_sports else 0.12),
                location=(side * width * 0.34, hl_y, hl_z),
                rotation=(0, 0, side * 0.12)
            )
        hl_obj = bpy.context.active_object
        hl_obj.name = f"Headlight_{'L' if side < 0 else 'R'}"
        hl_obj.data.materials.append(head_mat)
        hl_obj.parent = root

    if car_type == 'porsche-911':
        bpy.ops.mesh.primitive_cube_add(
            size=1.0,
            scale=(width * 0.84, 0.06, 0.06),
            location=(0, tl_y, hl_z + 0.06)
        )
        bar = bpy.context.active_object
        bar.name = "Taillight_Bar"
        bar.data.materials.append(tail_mat)
        bar.parent = root
    elif car_type == 'ford-mustang-gt':
        for side in [-1, 1]:
            for b in [-0.08, 0, 0.08]:
                bpy.ops.mesh.primitive_cube_add(
                    size=1.0,
                    scale=(0.04, 0.06, 0.20),
                    location=(side * (width * 0.34) + b, tl_y, hl_z + 0.04)
                )
                bar = bpy.context.active_object
                bar.name = f"Mustang_Tail_{side}_{b}"
                bar.data.materials.append(tail_mat)
                bar.parent = root
    else:
        for side in [-1, 1]:
            bpy.ops.mesh.primitive_cube_add(
                size=1.0,
                scale=(0.34, 0.06, 0.10),
                location=(side * width * 0.33, tl_y, hl_z + 0.04)
            )
            tl_obj = bpy.context.active_object
            tl_obj.name = f"Taillight_{'L' if side < 0 else 'R'}"
            tl_obj.data.materials.append(tail_mat)
            tl_obj.parent = root

    # 8. Wheels (Wheel_FL, Wheel_FR, Wheel_RL, Wheel_RR)
    wheel_r = 0.48 if (is_truck or is_jeep) else 0.35 if is_sports else 0.36
    tire_w = 0.32 if (is_truck or is_jeep) else 0.29 if is_sports else 0.26
    half_track = hw + 0.02
    y_front = -wheelbase / 2
    y_rear = wheelbase / 2

    wheels_config = [
        ("Wheel_FL", -half_track, y_front, wheel_r),
        ("Wheel_FR", half_track, y_front, wheel_r),
        ("Wheel_RL", -half_track, y_rear, wheel_r),
        ("Wheel_RR", half_track, y_rear, wheel_r),
    ]

    spokes_count = 5 if (is_truck or is_jeep) else 7 if is_sports else 6
    for wname, wx, wy, wr in wheels_config:
        create_wheel(
            parent_root=root,
            name=wname,
            x=wx, y=wy, z=wr,
            radius=wr, width=tire_w,
            spokes=spokes_count,
            tire_mat=tire_mat,
            rim_mat=rim_mat,
            caliper_mat=caliper_mat,
            disc_mat=disc_mat
        )

    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    bpy.ops.export_scene.gltf(
        filepath=output_path,
        export_format='GLB',
        use_selection=False,
        export_apply=True
    )
    print(f"SCULPTED_MODEL_GENERATED: {car_type} -> {output_path}")

if __name__ == '__main__':
    cars_to_build = [
        'chevrolet-corvette',
        'porsche-911',
        'ford-mustang-gt',
        'toyota-gr-supra',
        'mazda-mx-5-miata',
        'bmw-3-series',
        'tesla-model-3',
        'jeep-wrangler',
        'ford-f-150',
        'toyota-camry',
        'apex-hatch'
    ]

    target_dir = os.path.abspath("driving-game/public/models/cars")
    for car in cars_to_build:
        out_file = os.path.join(target_dir, f"{car}.glb")
        build_car(car, out_file)
    print("ALL_SCULPTED_MODELS_EXPORTED")
