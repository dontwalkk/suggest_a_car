import bpy
import math
import os
import sys

def create_mat(name, color=(0.8, 0.1, 0.1, 1.0), metallic=0.7, roughness=0.25, emission=(0, 0, 0, 1)):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs['Base Color'].default_value = color
        bsdf.inputs['Metallic'].default_value = metallic
        bsdf.inputs['Roughness'].default_value = roughness
        # Blender 4+ and 5+ use Emission Color
        if 'Emission Color' in bsdf.inputs:
            bsdf.inputs['Emission Color'].default_value = emission
        elif 'Emission' in bsdf.inputs:
            bsdf.inputs['Emission'].default_value = emission
    return mat

def create_wheel(name, radius=0.35, width=0.28, rim_color=(0.8, 0.8, 0.85, 1.0), spokes=5):
    # Wheel root container
    wheel_obj = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(wheel_obj)

    tire_mat = create_mat(f"{name}_TireMat", color=(0.05, 0.05, 0.06, 1.0), metallic=0.0, roughness=0.9)
    rim_mat = create_mat(f"{name}_RimMat", color=rim_color, metallic=0.85, roughness=0.2)

    # Tire mesh (cylinder oriented along X axis)
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=24, radius=radius, depth=width,
        rotation=(0, math.pi / 2, 0)
    )
    tire = bpy.context.active_object
    tire.name = f"{name}_Tire"
    tire.data.materials.append(tire_mat)
    tire.parent = wheel_obj

    # Rim cylinder
    rim_radius = radius * 0.65
    bpy.ops.mesh.primitive_cylinder_add(
        vertices=20, radius=rim_radius, depth=width + 0.01,
        rotation=(0, math.pi / 2, 0)
    )
    rim = bpy.context.active_object
    rim.name = f"{name}_Rim"
    rim.data.materials.append(rim_mat)
    rim.parent = wheel_obj

    # Spokes
    for i in range(spokes):
        angle = (i / spokes) * math.pi
        bpy.ops.mesh.primitive_cube_add(
            size=1.0,
            scale=(width + 0.015, rim_radius * 1.8, 0.04),
            rotation=(angle, 0, 0)
        )
        spoke = bpy.context.active_object
        spoke.name = f"{name}_Spoke_{i}"
        spoke.data.materials.append(rim_mat)
        spoke.parent = wheel_obj

    return wheel_obj

print("Testing car wheel generator...")
bpy.ops.wm.read_factory_settings(use_empty=True)
w = create_wheel("Wheel_FL", radius=0.36, width=0.26)
out_path = os.path.abspath("driving-game/public/models/cars/test_wheel.glb")
bpy.ops.export_scene.gltf(filepath=out_path, export_format='GLB')
print("WHEEL_EXPORT_SUCCESS ->", out_path)
