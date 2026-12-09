import { Tool } from '../core/types.js';

export interface TaskItem {
  text: string;
  status: 'pending' | 'in_progress' | 'completed';
}

export let currentTodoList: TaskItem[] = [];

export function resetTodoList() {
  currentTodoList = [];
}

export const todoListTool: Tool = {
  name: 'todo_list',
  definition: {
    name: 'todo_list',
    description: 'Update the live interactive task checklist shown to the user. For multi-step tasks or approved plans, call this at the start (first step "in_progress", rest "pending"), call it again after finishing each step to mark it "completed" and move "in_progress" to the next step, and call it once more when all steps are "completed".',
    parameters: {
      type: 'object',
      properties: {
        tasks: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              text: {
                type: 'string',
                description: 'Short, clear description of the task step'
              },
              status: {
                type: 'string',
                enum: ['pending', 'in_progress', 'completed'],
                description: 'Current status of the task'
              }
            },
            required: ['text', 'status']
          },
          description: 'The updated list of tasks'
        }
      },
      required: ['tasks']
    }
  },
  validateArgs: (args: any) => {
    if (!args || !Array.isArray(args.tasks)) {
      throw new Error('tasks must be an array of task objects');
    }
  },
  execute: async (args: { tasks: TaskItem[] }) => {
    currentTodoList = args.tasks;
    const completedCount = args.tasks.filter(t => t.status === 'completed').length;
    const totalCount = args.tasks.length;
    
    return JSON.stringify({
      status: 'success',
      type: 'todo_list',
      tasks: args.tasks,
      summary: `Updated plan progress: ${completedCount}/${totalCount} tasks completed`
    });
  }
};
